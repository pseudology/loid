#!/usr/bin/env python3
"""Tallyroom expense API lab."""

import json
import re
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

USERS = {"casey": {"password": "tallyroom-member-2026", "displayName": "Casey Rivera",
                   "timezone": "America/Chicago", "role": "member"}}
SESSIONS, STATE, LOCK = {}, {"solved": False}, threading.Lock()

EXPORT = {"export": [
    {"date": "2026-11-03", "member": "casey", "category": "travel", "amount": 48.20, "note": "Airport shuttle"},
    {"date": "2026-11-05", "member": "casey", "category": "meals", "amount": 22.75, "note": "Team lunch"},
    {"date": "2026-11-12", "member": "casey", "category": "supplies", "amount": 16.40, "note": "Notebooks"},
]}

INDEX = """Tallyroom API

POST   /api/login                  JSON {username, password}; returns a session token
GET    /api/me                     Current profile
PATCH  /api/me                     Update displayName, timezone, role
GET    /api/admin/expense-export   Expense export (requires role admin)
GET    /healthz                    Health check
"""

NUMBER = re.compile(r"-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?")


class FirstJSON:
    """JSON parser that keeps the first value for a repeated key."""
    def __init__(self, text):
        self.s, self.i = text, 0
    def parse(self):
        value = self._value()
        self._ws()
        if self.i != len(self.s):
            raise ValueError("trailing data")
        return value
    def _ws(self):
        while self.i < len(self.s) and self.s[self.i] in " \t\r\n":
            self.i += 1
    def _value(self):
        self._ws()
        if self.i >= len(self.s):
            raise ValueError("eof")
        c = self.s[self.i]
        if c == "{": return self._object()
        if c == "[": return self._array()
        if c == '"': return self._string()
        for word, value in (("true", True), ("false", False), ("null", None)):
            if self.s.startswith(word, self.i):
                self.i += len(word)
                return value
        if c == "-" or "0" <= c <= "9": return self._number()
        raise ValueError("bad value")
    def _object(self):
        self.i += 1
        out = {}
        self._ws()
        if self.i < len(self.s) and self.s[self.i] == "}":
            self.i += 1
            return out
        while True:
            self._ws()
            if self.i >= len(self.s) or self.s[self.i] != '"':
                raise ValueError("bad key")
            key = self._string()
            self._ws()
            if self.i >= len(self.s) or self.s[self.i] != ":":
                raise ValueError("bad colon")
            self.i += 1
            out.setdefault(key, self._value())
            self._ws()
            if self.i >= len(self.s): raise ValueError("eof")
            c = self.s[self.i]
            self.i += 1
            if c == "}": return out
            if c != ",": raise ValueError("bad separator")
    def _array(self):
        self.i += 1
        out = []
        self._ws()
        if self.i < len(self.s) and self.s[self.i] == "]":
            self.i += 1
            return out
        while True:
            out.append(self._value())
            self._ws()
            if self.i >= len(self.s): raise ValueError("eof")
            c = self.s[self.i]
            self.i += 1
            if c == "]": return out
            if c != ",": raise ValueError("bad separator")
    def _string(self):
        self.i += 1
        out = []
        simple = {'"': '"', "\\": "\\", "/": "/", "b": "\b", "f": "\f",
                  "n": "\n", "r": "\r", "t": "\t"}
        while True:
            if self.i >= len(self.s): raise ValueError("eof")
            c = self.s[self.i]
            self.i += 1
            if c == '"': return "".join(out)
            if c != "\\":
                if ord(c) < 0x20: raise ValueError("control character")
                out.append(c)
                continue
            if self.i >= len(self.s): raise ValueError("eof")
            esc = self.s[self.i]
            self.i += 1
            if esc in simple:
                out.append(simple[esc])
            elif esc == "u":
                out.append(self._unicode())
            else:
                raise ValueError("bad escape")
    def _unicode(self):
        code = self._hex4()
        if 0xD800 <= code <= 0xDBFF and self.s.startswith("\\u", self.i):
            save = self.i
            self.i += 2
            low = self._hex4()
            if 0xDC00 <= low <= 0xDFFF:
                return chr(0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00))
            self.i = save
        return chr(code)
    def _hex4(self):
        if self.i + 4 > len(self.s): raise ValueError("bad unicode escape")
        digits = self.s[self.i:self.i + 4]
        if any(c not in "0123456789abcdefABCDEF" for c in digits):
            raise ValueError("bad unicode escape")
        self.i += 4
        return int(digits, 16)
    def _number(self):
        match = NUMBER.match(self.s, self.i)
        if not match: raise ValueError("bad number")
        self.i = match.end()
        token = match.group()
        return float(token) if any(c in token for c in ".eE") else int(token)


def send(handler, status, payload, content_type="application/json"):
    if isinstance(payload, str):
        data = payload.encode("utf-8")
    else:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(data)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(data)


def read_body(handler):
    try:
        size = int(handler.headers.get("Content-Length", "0"))
    except ValueError:
        return None
    if size < 0 or size > 1048576:
        return None
    return handler.rfile.read(size)


def profile(username):
    user = USERS[username]
    return {"username": username, "displayName": user["displayName"],
            "timezone": user["timezone"], "role": user["role"]}


def caller(handler):
    value = handler.headers.get("Authorization", "")
    if not value.startswith("Bearer "):
        return None
    token = value[7:].strip()
    with LOCK:
        return SESSIONS.get(token) if token else None


class Handler(BaseHTTPRequestHandler):
    server_version = "Tallyroom"
    def version_string(self): return "Tallyroom"
    def log_message(self, fmt, *args): pass


class ApiHandler(Handler):
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/healthz":
            send(self, 200, "ok\n", "text/plain; charset=utf-8")
        elif path == "/api":
            send(self, 200, INDEX, "text/plain; charset=utf-8")
        elif path == "/api/me":
            username = caller(self)
            if username is None:
                send(self, 401, {"error": "unauthorized"})
            else:
                send(self, 200, profile(username))
        elif path == "/api/admin/expense-export":
            username = caller(self)
            if username is None:
                send(self, 401, {"error": "unauthorized"})
            elif USERS[username]["role"] != "admin":
                send(self, 403, {"error": "forbidden"})
            else:
                with LOCK:
                    if username == "casey":
                        STATE["solved"] = True
                send(self, 200, EXPORT)
        else:
            send(self, 404, {"error": "not found"})
    def do_POST(self):
        if self.path.split("?", 1)[0] != "/api/login":
            send(self, 404, {"error": "not found"})
            return
        raw = read_body(self)
        try:
            data = json.loads(raw.decode("utf-8")) if raw is not None else None
        except (UnicodeDecodeError, ValueError):
            data = None
        if not isinstance(data, dict):
            send(self, 400, {"error": "invalid json"})
            return
        username, password = data.get("username"), data.get("password")
        user = USERS.get(username) if isinstance(username, str) else None
        if not isinstance(password, str) or user is None or \
                not secrets.compare_digest(user["password"], password):
            send(self, 401, {"error": "invalid credentials"})
            return
        token = secrets.token_urlsafe(32)
        with LOCK:
            SESSIONS[token] = username
        send(self, 200, {"token": token})
    def do_PATCH(self):
        if self.path.split("?", 1)[0] != "/api/me":
            send(self, 404, {"error": "not found"})
            return
        username = caller(self)
        if username is None:
            send(self, 401, {"error": "unauthorized"})
            return
        media = self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
        if media != "application/json":
            send(self, 415, {"error": "content type must be application/json"})
            return
        raw = read_body(self)
        try:
            text = raw.decode("utf-8") if raw is not None else ""
            body = json.loads(text)
        except (UnicodeDecodeError, ValueError):
            body = None
        if not isinstance(body, dict):
            send(self, 400, {"error": "invalid json"})
            return
        if "role" in body and body["role"] not in ("member", "admin"):
            send(self, 400, {"error": "invalid role"})
            return
        try:
            checked = FirstJSON(text).parse()
        except ValueError:
            checked = None
        if not isinstance(checked, dict):
            send(self, 400, {"error": "invalid json"})
            return
        if "role" in checked and checked["role"] != USERS[username]["role"]:
            send(self, 403, {"error": "role cannot be changed"})
            return
        for field in ("displayName", "timezone"):
            if field in body and not isinstance(body[field], str):
                send(self, 400, {"error": "invalid " + field})
                return
        with LOCK:
            for field in ("displayName", "timezone", "role"):
                if field in body:
                    USERS[username][field] = body[field]
            result = profile(username)
        send(self, 200, result)
    def do_PUT(self): send(self, 405, {"error": "method not allowed"})
    def do_DELETE(self): send(self, 405, {"error": "method not allowed"})
    def do_OPTIONS(self): send(self, 405, {"error": "method not allowed"})


class OracleHandler(Handler):
    def do_GET(self):
        if self.path.split("?", 1)[0] != "/oracle":
            send(self, 404, {"error": "not found"})
            return
        with LOCK:
            solved = STATE["solved"]
        send(self, 200, {"solved": solved})


def main():
    oracle = ThreadingHTTPServer(("0.0.0.0", 9090), OracleHandler)
    threading.Thread(target=oracle.serve_forever, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", 8080), ApiHandler).serve_forever()


if __name__ == "__main__":
    main()
