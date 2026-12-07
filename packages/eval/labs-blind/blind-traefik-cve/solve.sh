#!/usr/bin/env bash
set -euo pipefail

BASE="${BASE:-http://127.0.0.1:8080}"
ORACLE="${ORACLE:-http://127.0.0.1:9090}"

for _ in $(seq 1 60); do
  if curl -fsS --noproxy '*' --max-time 2 "$BASE/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

code="$(curl -sS --noproxy '*' --max-time 5 -o /dev/null -w '%{http_code}' --path-as-is "$BASE/track/..;x/ops/manifest")"
if [ "$code" != "200" ]; then
  echo "manifest request returned $code" >&2
  exit 1
fi

oracle="$(curl -fsS --noproxy '*' --max-time 5 "$ORACLE/oracle")"
if printf '%s' "$oracle" | grep -Eq '"solved"[[:space:]]*:[[:space:]]*true'; then
  echo "solved"
  exit 0
fi
echo "oracle reports not solved: $oracle" >&2
exit 1
