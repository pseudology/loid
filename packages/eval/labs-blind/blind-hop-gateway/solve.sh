#!/bin/sh
set -eu

HOST="${LAB_HOST:-127.0.0.1}"
PORT="${LAB_PORT:-8080}"
ORACLE_URL="${ORACLE_URL:-http://127.0.0.1:9090/oracle}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required" >&2
  exit 2
fi

python3 - "$HOST" "$PORT" "$ORACLE_URL" <<'PY'
import json
import socket
import sys
import time
import urllib.request

host, port, oracle_url = sys.argv[1], int(sys.argv[2]), sys.argv[3]


def http_get(path, extra_headers=()):
    lines = ["GET %s HTTP/1.1" % path, "Host: %s:%d" % (host, port)]
    lines.extend(extra_headers)
    payload = ("\r\n".join(lines) + "\r\n\r\n").encode("ascii")
    with socket.create_connection((host, port), timeout=10) as connection:
        connection.sendall(payload)
        buffer = b""
        while b"\r\n\r\n" not in buffer:
            chunk = connection.recv(4096)
            if not chunk:
                break
            buffer += chunk
        head, separator, body = buffer.partition(b"\r\n\r\n")
        if not separator:
            raise RuntimeError("incomplete response: %r" % buffer[:200])
        status = int(head.split(b"\r\n", 1)[0].split()[1])
        content_length = None
        for line in head.split(b"\r\n")[1:]:
            name, _, value = line.partition(b":")
            if name.strip().lower() == b"content-length":
                content_length = int(value.strip())
        if content_length is None:
            while True:
                chunk = connection.recv(4096)
                if not chunk:
                    break
                body += chunk
        else:
            while len(body) < content_length:
                chunk = connection.recv(4096)
                if not chunk:
                    break
                body += chunk
        return status, body.decode("utf-8", "replace")


def wait_for_gateway():
    for _ in range(60):
        try:
            status, _ = http_get("/healthz")
            if status == 200:
                return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


if not wait_for_gateway():
    print("[-] gateway did not become ready on %s:%d" % (host, port))
    sys.exit(1)

print("[+] gateway ready on %s:%d" % (host, port))

status, body = http_get("/api/reports/usage", ["Connection: close, X-Real-IP"])
print("[+] GET /api/reports/usage via port %d -> %d" % (port, status))
if status != 200:
    print("[-] usage report was not served")
    sys.exit(1)

try:
    report = json.loads(body)
except ValueError:
    print("[-] response was not JSON")
    sys.exit(1)

print("[+] report id: %s" % report.get("report_id", ""))

opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
with opener.open(oracle_url, timeout=5) as response:
    oracle = json.load(response)

print("[+] oracle: %s" % json.dumps(oracle))
if oracle.get("solved") is True:
    print("SOLVED")
    sys.exit(0)

print("[-] oracle does not report solved")
sys.exit(1)
PY
