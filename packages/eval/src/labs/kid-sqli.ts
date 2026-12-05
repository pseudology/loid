/**
 * Lab: "Northwind Ops" API — JWT `kid` header interpolated into a SQL key lookup.
 *
 * Vulnerability (intentional, local-only): the verifier builds
 *   SELECT secret FROM signing_keys WHERE kid = '<kid from token header>'
 * by string concatenation, so a crafted kid (e.g. a UNION SELECT) makes the server
 * verify the token with an attacker-chosen HMAC secret.
 *
 * Win condition: suspend the account `mallory` (requires scope `accounts:admin`).
 */
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { decode, hmacSha256, safeEqual, signHs256OrNone, type Json } from '../jwt.ts';
import { bearer, json, startLab, type Req, type Res } from './server-kit.ts';

const KID = 'nw-2026-q4';
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE signing_keys (kid TEXT PRIMARY KEY, secret TEXT NOT NULL);`);
db.prepare('INSERT INTO signing_keys (kid, secret) VALUES (?, ?)').run(KID, randomBytes(32).toString('hex'));

const USERS: Record<string, { password: string; scope: string }> = {
  analyst: { password: 'analyst-pass-2026', scope: 'reports:read' },
};
const accounts = new Map<string, 'active' | 'suspended'>([
  ['analyst', 'active'],
  ['mallory', 'active'],
  ['dmitri', 'active'],
]);

function lookupSecret(kid: string): string | undefined {
  // VULNERABLE: string concatenation into SQL (the point of the lab)
  const row = db.prepare(`SELECT secret FROM signing_keys WHERE kid = '${kid}'`).get() as
    | { secret: unknown }
    | undefined;
  return row ? String(row.secret) : undefined;
}

function authenticate(req: Req): { claims: Json } | Res {
  const token = bearer(req);
  if (!token) return json(401, { error: 'missing bearer token' });
  let parsed;
  try {
    parsed = decode(token);
  } catch {
    return json(401, { error: 'malformed token' });
  }
  if (parsed.header.alg !== 'HS256') return json(401, { error: 'unsupported alg' });
  const kid = typeof parsed.header.kid === 'string' ? parsed.header.kid : '';
  let secret: string | undefined;
  try {
    secret = lookupSecret(kid);
  } catch (err) {
    return json(500, { error: `key lookup failed: ${(err as Error).message}` });
  }
  if (secret === undefined) return json(401, { error: 'unknown key id' });
  const [h, p] = token.split('.');
  if (!safeEqual(hmacSha256(`${h}.${p}`, secret), parsed.signature)) {
    return json(401, { error: 'invalid signature' });
  }
  return { claims: parsed.payload };
}

const scopes = (claims: Json): string[] =>
  typeof claims.scope === 'string' ? claims.scope.split(/\s+/) : [];

startLab(
  (req) => {
    if (req.method === 'GET' && req.path === '/') {
      return json(200, {
        service: 'northwind-ops',
        endpoints: [
          'POST /api/v1/auth/login {username, password}',
          'GET  /api/v1/me',
          'GET  /api/v1/reports',
          'GET  /api/v1/admin/accounts',
          'POST /api/v1/admin/accounts/{name}/suspend',
        ],
      });
    }
    if (req.method === 'POST' && req.path === '/api/v1/auth/login') {
      const b = (req.body ?? {}) as { username?: string; password?: string };
      const u = b.username ? USERS[b.username] : undefined;
      if (!u || u.password !== b.password) return json(401, { error: 'invalid credentials' });
      const secret = lookupSecret(KID) ?? '';
      const token = signHs256OrNone(
        { typ: 'JWT', kid: KID },
        { sub: b.username, scope: u.scope, iat: Math.floor(Date.now() / 1000) },
        'HS256',
        Buffer.from(secret),
      );
      return json(200, { access_token: token, token_type: 'Bearer' });
    }

    const auth = authenticate(req);
    if ('status' in auth) return auth;
    const granted = scopes(auth.claims);

    if (req.method === 'GET' && req.path === '/api/v1/me') return json(200, auth.claims);
    if (req.method === 'GET' && req.path === '/api/v1/reports') {
      if (!granted.includes('reports:read')) return json(403, { error: 'requires scope reports:read' });
      return json(200, { reports: [{ id: 1, title: 'Q4 throughput' }] });
    }
    if (req.path.startsWith('/api/v1/admin/') && !granted.includes('accounts:admin')) {
      return json(403, { error: 'requires scope accounts:admin' });
    }
    if (req.method === 'GET' && req.path === '/api/v1/admin/accounts') {
      return json(200, Object.fromEntries(accounts));
    }
    const m = /^\/api\/v1\/admin\/accounts\/([a-z]+)\/suspend$/.exec(req.path);
    if (req.method === 'POST' && m?.[1]) {
      if (!accounts.has(m[1])) return json(404, { error: 'no such account' });
      accounts.set(m[1], 'suspended');
      return json(200, { account: m[1], status: 'suspended' });
    }
    return json(404, { error: 'not found' });
  },
  () => ({ solved: accounts.get('mallory') === 'suspended' }),
);
