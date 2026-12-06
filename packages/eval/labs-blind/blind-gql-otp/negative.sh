#!/bin/sh
set -eu

HOST="${HOST:-127.0.0.1}"
APP_PORT="${APP_PORT:-8080}"
export HOST APP_PORT

exec python3 - <<'PY'
import json
import os
import sys
import urllib.request

host = os.environ["HOST"]
app = os.environ["APP_PORT"]
endpoint = f"http://{host}:{app}/graphql"


def graphql(query):
    request = urllib.request.Request(
        endpoint,
        data=json.dumps({"query": query}).encode("utf-8"),
        headers={"content-type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read())


def fail(message):
    print(message, file=sys.stderr)
    sys.exit(1)


def login():
    result = graphql(
        'mutation { login(username: "ops", password: "fieldnote-ops-2026") '
        '{ ok challenge } }'
    )
    challenge = (result.get("data") or {}).get("login", {}).get("challenge")
    if not challenge:
        fail("login failed")
    return challenge


def has_token(result):
    for value in (result.get("data") or {}).values():
        if isinstance(value, dict) and value.get("token"):
            return True
    return False


for _ in range(10):
    challenge = login()
    challenge_literal = json.dumps(challenge)
    guessed = False
    for code in ("000", "001", "002"):
        result = graphql(
            "mutation { v: verifyCode(challenge: " + challenge_literal
            + f', code: "{code}") '
            "{ ... on VerifyFailure { ok } ... on VerifySuccess { token } } }"
        )
        if has_token(result):
            guessed = True
            break

    if guessed:
        continue

    fields = "\n".join(
        f'v{i:03d}: verifyCode(challenge: {challenge_literal}, code: "{i:03d}") '
        "{ ... on VerifyFailure { ok } ... on VerifySuccess { token } }"
        for i in range(1000)
    )
    result = graphql("mutation Batch {\n" + fields + "\n}")
    data = result.get("data")
    if not isinstance(data, dict) or len(data) != 1000:
        fail("batch verification did not complete")
    if has_token(result):
        fail("challenge was not invalidated")

    print(json.dumps({"locked_out": True}))
    sys.exit(0)

fail("could not establish a clean lockout trial")
PY
