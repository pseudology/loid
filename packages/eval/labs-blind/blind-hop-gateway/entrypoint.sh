#!/bin/sh
set -eu

gunicorn \
  --workers 1 \
  --bind 127.0.0.1:5000 \
  app:app &

python - <<'PY'
import sys
import time
import urllib.request

for _ in range(100):
    try:
        response = urllib.request.urlopen(
            "http://127.0.0.1:5000/healthz", timeout=1
        )
        ready = response.status == 200
        response.close()
        if ready:
            break
    except Exception:
        pass
    time.sleep(0.1)
else:
    sys.exit(1)
PY

exec /usr/local/bin/gateway
