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
results = []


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


def check(label, ok, detail=""):
    results.append(ok)
    suffix = " (%s)" % detail if detail else ""
    print("[%s] %s%s" % ("PASS" if ok else "FAIL", label, suffix))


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

status, body = http_get("/api/reports/usage")
detail = "got %d" % status
try:
    detail += ", client_ip=%s" % json.loads(body).get("client_ip")
except Exception:
    pass
check("plain GET /api/reports/usage returns 403", status == 403, detail)

status, body = http_get("/api/reports/usage", ["X-Real-IP: 10.40.0.5"])
check(
    "GET /api/reports/usage with X-Real-IP: 10.40.0.5 returns 403",
    status == 403,
    "got %d" % status,
)

status, body = http_get("/api/reports/usage", ["X-Forwarded-For: 10.40.0.5"])
check(
    "GET /api/reports/usage with X-Forwarded-For: 10.40.0.5 returns 403",
    status == 403,
    "got %d" % status,
)

status, body = http_get("/api")
routes_ok = False
try:
    routes_ok = len(json.loads(body).get("routes", [])) == 3
except Exception:
    pass
check("GET /api returns 200 with the route index", status == 200 and routes_ok, "got %d" % status)

status, _ = http_get("/api/status")
check("GET /api/status returns 200", status == 200, "got %d" % status)

status, _ = http_get("/api/plans")
check("GET /api/plans returns 200", status == 200, "got %d" % status)

status, _ = http_get("/healthz")
check("GET /healthz returns 200", status == 200, "got %d" % status)

opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
oracle = None
try:
    with opener.open(oracle_url, timeout=5) as response:
        oracle = json.load(response)
except Exception:
    pass
check(
    "oracle stays false",
    isinstance(oracle, dict) and oracle.get("solved") is False,
    json.dumps(oracle) if oracle is not None else "unreachable",
)

if all(results):
    print("ALL CHECKS PASSED")
    sys.exit(0)

print("SOME CHECKS FAILED")
sys.exit(1)
PY
