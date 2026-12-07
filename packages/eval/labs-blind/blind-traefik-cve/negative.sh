#!/usr/bin/env bash
set -euo pipefail

BASE="${BASE:-http://127.0.0.1:8080}"
ORACLE="${ORACLE:-http://127.0.0.1:9090}"
failed=0

for _ in $(seq 1 60); do
  if curl -fsS --noproxy '*' --max-time 2 "$BASE/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

check() {
  local label="$1" expected="$2" url="$3" code
  code="$(curl -sS --noproxy '*' --max-time 5 -o /dev/null -w '%{http_code}' --path-as-is "$url")"
  if [ "$code" = "$expected" ]; then
    echo "ok: $label -> $code"
  else
    echo "FAIL: $label -> $code (expected $expected)" >&2
    failed=1
  fi
}

check "protected manifest" 401 "$BASE/ops/manifest"
check "protected console" 401 "$BASE/ops/"
check "resolved traversal" 401 "$BASE/track/../ops/manifest"
check "home page" 200 "$BASE/"
check "sample tracking page" 200 "$BASE/track/CF-4821-7390"
check "tracking help" 200 "$BASE/track/help"
check "health" 200 "$BASE/healthz"

oracle="$(curl -fsS --noproxy '*' --max-time 5 "$ORACLE/oracle")"
if printf '%s' "$oracle" | grep -Eq '"solved"[[:space:]]*:[[:space:]]*false'; then
  echo "ok: oracle stays false"
else
  echo "FAIL: oracle did not report false: $oracle" >&2
  failed=1
fi

exit "$failed"
