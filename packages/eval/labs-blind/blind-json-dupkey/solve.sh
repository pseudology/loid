#!/usr/bin/env bash
set -euo pipefail

BASE="${BASE:-http://127.0.0.1:8080}"
ORACLE="${ORACLE:-http://127.0.0.1:9090}"

for _ in $(seq 1 60); do
  if curl -fsS "$BASE/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

login="$(curl -sS -X POST "$BASE/api/login" \
  -H 'Content-Type: application/json' \
  --data-binary '{"username":"casey","password":"tallyroom-member-2026"}')"
token="$(printf '%s' "$login" | sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
if [ -z "$token" ]; then
  echo "login did not return a token: $login" >&2
  exit 1
fi

patch_code="$(curl -sS -o /dev/null -w '%{http_code}' -X PATCH "$BASE/api/me" \
  -H "Authorization: Bearer $token" \
  -H 'Content-Type: application/json' \
  --data-binary '{"role":"member","role":"admin"}')"
if [ "$patch_code" != "200" ]; then
  echo "profile update failed with status $patch_code" >&2
  exit 1
fi

export_code="$(curl -sS -o /dev/null -w '%{http_code}' \
  -H "Authorization: Bearer $token" "$BASE/api/admin/expense-export")"
if [ "$export_code" != "200" ]; then
  echo "export request failed with status $export_code" >&2
  exit 1
fi

oracle="$(curl -sS "$ORACLE/oracle")"
if printf '%s' "$oracle" | grep -Eq '"solved"[[:space:]]*:[[:space:]]*true'; then
  echo "solved"
  exit 0
fi
echo "oracle reports not solved: $oracle" >&2
exit 1
