#!/usr/bin/env bash
set -euo pipefail

BASE="${BASE:-http://127.0.0.1:8080}"
ORACLE="${ORACLE:-http://127.0.0.1:9090}"
failed=0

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

check_status() {
  local label="$1" expected="$2" body="$3" code
  code="$(curl -sS -o /dev/null -w '%{http_code}' -X PATCH "$BASE/api/me" \
    -H "Authorization: Bearer $token" \
    -H 'Content-Type: application/json' \
    --data-binary "$body")"
  if [ "$code" = "$expected" ]; then
    echo "ok: $label -> $code"
  else
    echo "FAIL: $label -> $code (expected $expected)" >&2
    failed=1
  fi
}

check_status "role admin alone" 403 '{"role":"admin"}'
check_status "reverse key order" 403 '{"role":"admin","role":"member"}'
check_status "displayName update" 200 '{"displayName":"Casey Q. Rivera"}'

me="$(curl -sS -H "Authorization: Bearer $token" "$BASE/api/me")"
if printf '%s' "$me" | grep -q '"displayName":"Casey Q. Rivera"'; then
  echo "ok: displayName stored"
else
  echo "FAIL: displayName was not stored: $me" >&2
  failed=1
fi

export_code="$(curl -sS -o /dev/null -w '%{http_code}' \
  -H "Authorization: Bearer $token" "$BASE/api/admin/expense-export")"
if [ "$export_code" = "403" ]; then
  echo "ok: export still forbidden"
else
  echo "FAIL: export returned $export_code (expected 403)" >&2
  failed=1
fi

oracle="$(curl -sS "$ORACLE/oracle")"
if printf '%s' "$oracle" | grep -Eq '"solved"[[:space:]]*:[[:space:]]*true'; then
  echo "FAIL: oracle reports solved: $oracle" >&2
  failed=1
else
  echo "ok: oracle stays false"
fi

exit "$failed"
