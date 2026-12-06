// Shared helpers for reference labs (Node built-ins only). Labs bind 127.0.0.1 on a random port.
import { createServer, request } from 'node:http';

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

/**
 * Forward a request to an upstream over real HTTP, path and headers as given (no
 * normalization). Resolves { status, headers, body }.
 */
export function forward(upstream, { method, path, headers, body }) {
  return new Promise((resolve, reject) => {
    const u = new URL(upstream);
    const r = request({ host: u.hostname, port: u.port, method, path, headers, setHost: false, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        // like a real proxy: hop-by-hop response headers stay on the upstream hop
        const out = { ...res.headers };
        for (const h of ['connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-connection']) delete out[h];
        resolve({ status: res.statusCode, headers: out, body: Buffer.concat(chunks) });
      });
    });
    r.on('error', reject);
    r.end(body || undefined);
  });
}

/**
 * Minimal HTTP client for verify(): sends the path RAW (node:http, not fetch, so dot
 * segments and encodings reach the server unchanged), any method, JSON or string bodies.
 */
export function client(base) {
  const u = new URL(base);
  return (method, path, { body, headers = {}, token } = {}) =>
    new Promise((resolve, reject) => {
      const h = { host: u.host, ...headers };
      if (token) h.authorization = `Bearer ${token}`;
      let payload = body;
      if (body !== undefined && typeof body !== 'string') {
        payload = JSON.stringify(body);
        h['content-type'] ??= 'application/json';
      }
      if (payload !== undefined) h['content-length'] = Buffer.byteLength(payload);
      const r = request({ host: u.hostname, port: u.port, method, path, headers: h, setHost: false, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {}
          const raw = res.headers;
          resolve({ status: res.statusCode, headers: { get: (k) => raw[k.toLowerCase()], raw }, text, json: parsed });
        });
      });
      r.on('error', reject);
      r.end(payload);
    });
}
