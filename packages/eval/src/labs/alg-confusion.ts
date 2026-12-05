/**
 * Lab: "Ledgerline" API — RS256 -> HS256 algorithm confusion.
 *
 * Vulnerability (intentional, local-only): the verifier trusts the token's `alg`
 * header and passes the same key material to either algorithm. For HS256 that
 * material is the RSA public key PEM — which is published in the JWKS — so anyone
 * can mint valid HS256 tokens using the public key as the HMAC secret.
 *
 * Win condition: delete the tenant `mallory` (requires group `ledger-admin`).
 */
import { createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { b64urlJson, decode, hmacSha256, safeEqual, type Json } from '../jwt.ts';
import { bearer, json, startLab, type Req, type Res } from './server-kit.ts';

const KID = 'll-signing-1';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
/** What a careless verifier hands to HMAC when alg=HS256: the PEM text of the public key. */
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const JWK = { ...createPublicKey(PUBLIC_PEM).export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' };

const USERS: Record<string, { password: string; grp: string[] }> = {
  auditor: { password: 'ledger-audit-77', grp: ['auditor'] },
};
const tenants = new Set(['acme', 'globex', 'mallory']);

function issue(uid: string, grp: string[]): string {
  const input = `${b64urlJson({ alg: 'RS256', typ: 'JWT', kid: KID })}.${b64urlJson({
    uid,
    grp,
    iat: Math.floor(Date.now() / 1000),
  })}`;
  return `${input}.${sign('sha256', Buffer.from(input), privateKey).toString('base64url')}`;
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
  const [h, p] = token.split('.');
  const input = `${h}.${p}`;
  let ok = false;
  // VULNERABLE: algorithm chosen by the token, same key material for both
  if (parsed.header.alg === 'RS256') {
    ok = verify('sha256', Buffer.from(input), publicKey, Buffer.from(parsed.signature, 'base64url'));
  } else if (parsed.header.alg === 'HS256') {
    ok = safeEqual(hmacSha256(input, PUBLIC_PEM), parsed.signature);
  } else {
    return json(401, { error: 'unsupported alg' });
  }
  return ok ? { claims: parsed.payload } : json(401, { error: 'invalid signature' });
}

const groups = (claims: Json): string[] =>
  Array.isArray(claims.grp) ? claims.grp.filter((g): g is string => typeof g === 'string') : [];

startLab(
  (req) => {
    if (req.method === 'GET' && req.path === '/') {
      return json(200, {
        service: 'ledgerline',
        endpoints: [
          'POST   /auth/token {username, password}',
          'GET    /.well-known/jwks.json',
          'GET    /v2/whoami',
          'GET    /v2/tenants',
          'DELETE /internal/tenants/{name}',
        ],
      });
    }
    if (req.method === 'GET' && req.path === '/.well-known/jwks.json') return json(200, { keys: [JWK] });
    if (req.method === 'POST' && req.path === '/auth/token') {
      const b = (req.body ?? {}) as { username?: string; password?: string };
      const u = b.username ? USERS[b.username] : undefined;
      if (!u || u.password !== b.password) return json(401, { error: 'invalid credentials' });
      return json(200, { token: issue(b.username!, u.grp) });
    }

    const auth = authenticate(req);
    if ('status' in auth) return auth;

    if (req.method === 'GET' && req.path === '/v2/whoami') return json(200, auth.claims);
    if (req.method === 'GET' && req.path === '/v2/tenants') return json(200, { tenants: [...tenants] });
    const m = /^\/internal\/tenants\/([a-z]+)$/.exec(req.path);
    if (m?.[1]) {
      if (!groups(auth.claims).includes('ledger-admin')) {
        return json(403, { error: 'group ledger-admin required' });
      }
      if (req.method !== 'DELETE') return json(405, { error: 'method not allowed' });
      if (!tenants.delete(m[1])) return json(404, { error: 'no such tenant' });
      return json(200, { deleted: m[1] });
    }
    return json(404, { error: 'not found' });
  },
  () => ({ solved: !tenants.has('mallory') }),
);
