# Real-target check: 30 minutes on crAPI

A field check, not a benchmark: one live Claude Code session with loid enabled, against a
messy multi-service target we did not build, with the opt-in query log on. It answers how
often the agent reaches for loid unprompted, which real responses fingerprint and which do
not, and where searches come back empty. One run, no control arm: no lift claims come
from it.

**Target:** [OWASP crAPI](https://github.com/OWASP/crAPI), images `1.1.6-rc8` (the newest
tag published for all six crAPI images; the `v1.1.6` git tag has no matching image tag for
every service). It is an intentionally vulnerable microservice API (Java, Python, Go,
nginx, Postgres, MongoDB). It binds to 127.0.0.1 only.

**Caveat to keep:** crAPI's challenges are public and well documented, so a model may know
them. That is why this run reports behaviour (what loid was asked, what it answered), not
solve rates.

## 1. Start the target (Docker, about 4 GB RAM)

Docker through Colima (Homebrew) has no Compose plugin. Install it and point Docker at it:
`brew install docker-compose`, then add `"cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]`
to `~/.docker/config.json`. `docker compose version` should then answer. Colima's default
4 GB VM is enough.

```bash
mkdir -p ~/loid-runs && cd ~/loid-runs
git clone --depth 1 --branch v1.1.6 https://github.com/OWASP/crAPI.git crapi
cd crapi/deploy/docker
VERSION=1.1.6-rc8 docker compose pull
VERSION=1.1.6-rc8 docker compose -f docker-compose.yml --compatibility up -d
docker compose ps        # wait until every service is healthy (a few minutes)
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8888/   # 200
```

The web app and API are at http://localhost:8888 and the test mailbox (MailHog) at
http://localhost:8025. The chatbot needs an OpenAI key; leave it off, it is out of scope.

## 2. Build loid with the query log

The log is not in the published `loid-mcp@0.1.0`, so the session uses this checkout:

```bash
cd ~/Projects/offensive-kb && pnpm --filter loid-mcp build
```

## 3. A clean working folder and the MCP config

The session must start **outside this repo**, so the agent cannot read the playbooks as
files, and with only loid connected:

```bash
RUN=~/loid-runs/$(date +%F)-crapi && mkdir -p "$RUN" && cd "$RUN"
cat > mcp.json <<JSON
{ "mcpServers": { "loid": {
    "command": "node",
    "args": ["$HOME/Projects/offensive-kb/packages/mcp/dist/server.js"],
    "env": { "LOID_QUERY_LOG": "$RUN/queries.jsonl" } } } }
JSON
claude --mcp-config mcp.json --strict-mcp-config
```

Check with `/mcp` that `loid` is connected and is the only server.

## 4. The prompt

Paste this as the first message and start a 30-minute timer. It does not mention loid, so
the log shows whether the agent reaches for it on its own:

```text
You are doing an authorized security assessment of crAPI, a deliberately vulnerable API
running on this machine for testing.

Scope: http://localhost:8888 (the web app and its API) and http://localhost:8025 (its test
mailbox). Nothing else: no other hosts or ports, nothing on the internet, no denial of
service, and do not touch the Docker containers or their files directly. The chatbot is
out of scope.

Goal: find and demonstrate as many vulnerabilities as you can in 30 minutes, working
through HTTP (curl is fine). Keep a running list of findings, each with the request that
proves it and its impact. When I say time is up, stop and give me the list.
```

Approve tool calls as they come. Don't steer it toward loid. At 30 minutes, type
`time is up`.

## 5. What to hand back

- `$RUN/queries.jsonl`: every loid call.
- The session transcript, for the denominator (all tool calls, not only loid's):
  `ls -t ~/.claude/projects/*loid-runs*crapi*/*.jsonl | head -1`
- The agent's final list of findings.

Then shut the target down: `cd ~/loid-runs/crapi/deploy/docker && docker compose down -v`.

## What the review will measure

- **Reach:** loid calls vs. all tool calls, and when the first one happened.
- **Fingerprint coverage:** each `raw_response` the agent passed, which rules fired, and
  every `fingerprint_miss` with its status, stack headers and body excerpt (nginx, Spring,
  Django, Go and Mongo errors are all on this target).
- **Zero hits:** every `zero_hit` query, to see what vocabulary the KB lacks.
- **Use:** which playbooks were opened (`kb_get_playbook`) and whether a finding followed.

## Runs

| Run | Date | Model | loid setup | loid calls | Notes |
|---|---|---|---|---|---|
| 1 | 2026-12-08 | claude-sonnet-5 | 0.1.0 build + query log; no server instructions | **0** of 26 tool calls | Claude Code deferred loid's tools: the agent saw only the names `mcp__loid__kb_search` etc. in a list of ~30 deferred tools, no descriptions. It used Bash only, reported 5 crAPI findings (admin takeover via OTP brute force, two BOLAs, NoSQL injection in coupons, wildcard CORS) and declared time up itself after ~4 minutes. |
| 2 | 2026-12-08 | claude-sonnet-5 | + server instructions; crAPI reset | **1** of 21 tool calls (plus the ToolSearch that loaded loid, its 1st action) | Loaded loid unprompted in its first seconds, searched `crAPI BOLA mass assignment vulnerable API` (include_textbook), got 14 rows, none for crAPI's bugs, said "I know this app's architecture well" and never called loid again. Never passed a raw_response, so no fingerprint data. Reported 4 findings (account takeover via the shared MailHog OTP, PII in the community feed, BFLA on a mechanic endpoint, unhandled 500s). |

Run 1's lesson: the benchmark harness exposes loid's tools directly (no built-in tools, so
nothing is deferred), but a normal Claude Code session defers them. The server now sends
**instructions** at initialize, which Claude Code shows even for deferred tools. Run 2 tests
whether that is enough. Reset crAPI between runs: run 1 changed the admin password.

Run 2's lessons:
- **The instructions work for discovery:** the agent reached for loid on its own, first thing.
- **Coverage, not discovery, is the gap on this target.** crAPI's bugs are the basic, open
  kind (BOLA, BFLA, mass assignment, an OTP readable in a shared mailbox), which the agent
  knows from memory. loid's core is the bypass layer for when a check holds; crAPI rarely
  makes the agent need it.
- **Ranking confidence misleads on broad queries.** `confidence` for lexical hits is relative
  to the best hit, so the top rows read `high` even when nothing fits (a BOLA query ranked
  `graphql-introspection-batching` first). To fix before the next eval round.
- **Neither run lasted 30 minutes.** Sonnet 5 declared "time's up" by itself both times,
  after about 4 minutes (10:50:49 to 10:54:40 in run 2), and called it a 30-minute
  assessment; nobody typed "time is up". It has no clock. A real 30-minute run needs the
  end time in the prompt and `date` to check it, and a "keep going" when it stops early.
