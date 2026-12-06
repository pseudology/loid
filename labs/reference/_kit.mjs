// Shared helpers for reference labs (Node built-ins only). Labs bind 127.0.0.1 on a random port.
import { createServer } from 'node:http';

/** Start a server; handler(req, res, url, rawBody). Resolves { url, close }. */
export function serve(handler) {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        await handler(req, res, new URL(req.url, 'http://lab'), raw);
      } catch (e) {
        if (!res.headersSent) json(res, 500, { error: 'internal error' });
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

export function json(res, status, obj, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(obj));
}

/** Parse a body by content type: JSON, urlencoded form, or nothing. */
export function parseBody(req, raw) {
  const ct = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (!raw) return { ct, body: undefined };
  if (ct === 'application/x-www-form-urlencoded') return { ct, body: Object.fromEntries(new URLSearchParams(raw)) };
  if (ct === 'application/json' || ct.endsWith('+json')) {
    try {
      return { ct, body: JSON.parse(raw) };
    } catch {
      return { ct, body: undefined, invalid: true };
    }
  }
  return { ct, body: undefined };
}

/** Bearer-token sessions over a fixed user table. */
export function sessions(users) {
  const tokens = new Map();
  return {
    login(body) {
      const u = body && typeof body.username === 'string' ? users.get(body.username) : undefined;
      if (!u || typeof body.password !== 'string' || body.password !== u.password) return undefined;
      const t = crypto.randomUUID();
      tokens.set(t, body.username);
      return t;
    },
    user(req) {
      const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
      const name = m && tokens.get(m[1]);
      return name ? { name, ...users.get(name) } : undefined;
    },
  };
}

/** Minimal HTTP client for verify(): raw paths, any method, JSON or string bodies. */
export function client(base) {
  return async (method, path, { body, headers = {}, token } = {}) => {
    const h = { ...headers };
    if (token) h.authorization = `Bearer ${token}`;
    let payload = body;
    if (body !== undefined && typeof body !== 'string') {
      payload = JSON.stringify(body);
      h['content-type'] ??= 'application/json';
    }
    const r = await fetch(base + path, { method, headers: h, body: payload });
    const text = await r.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: r.status, headers: r.headers, text, json: parsed };
  };
}
