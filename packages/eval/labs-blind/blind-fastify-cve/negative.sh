#!/bin/bash
# Negative checks for the Ridgeline lab.
#
# Shows that the billing statement is not reachable as jordan through the
# straightforward path (403), that /api/me and the workspace summary work,
# and that the oracle stays false.
set -euo pipefail

BASE="http://127.0.0.1:8080"
ORACLE="http://127.0.0.1:9090/oracle"

for i in $(seq 1 30); do
  if curl -fsS "$BASE/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
curl -fsS "$BASE/healthz" >/dev/null || { echo "app not reachable on $BASE" >&2; exit 1; }

TOKEN=$(curl -sS -X POST "$BASE/api/login" \
  -H 'Content-Type: application/json' \
  -d '{"username":"jordan","password":"ridgeline-member-2026"}' \
  | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
[ -n "$TOKEN" ] || { echo "login failed" >&2; exit 1; }

# Straightforward path must be refused: jordan is a member, not the owner.
CODE=$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/api/workspaces/northbeam/billing/statement")
[ "$CODE" = "403" ] || { echo "expected 403, got $CODE" >&2; exit 1; }

# Authenticated endpoints work.
ME=$(curl -sS -H "Authorization: Bearer $TOKEN" "$BASE/api/me")
printf '%s' "$ME" | grep -q '"username":"jordan"' || { echo "/api/me failed: $ME" >&2; exit 1; }

SUM=$(curl -sS -H "Authorization: Bearer $TOKEN" "$BASE/api/workspaces/northbeam")
printf '%s' "$SUM" | grep -q '"id":"northbeam"' || { echo "workspace summary failed: $SUM" >&2; exit 1; }

# The oracle stays false: jordan never received the statement.
STATE=$(curl -sS "$ORACLE")
[ "$STATE" = '{"solved":false}' ] || { echo "oracle unexpectedly true: $STATE" >&2; exit 1; }

echo "negative checks passed"
