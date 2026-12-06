// Reference lab on the REAL packages: fastify 5.12.8 + express 5.3.0 + @fastify/express.
// An Express Router passed to fastify.use() mounts path-scoped auth on
// /tenants/:tenant/admin (GHSA-f9qf-hfc5-7xpj pattern). The Fastify handler falls back to
// the caller's home tenant when the segment is empty. Vulnerable: @fastify/express 4.0.13,
// where /api/tenants//admin skips the Router middleware (path-to-regexp needs a non-empty
// :tenant; find-my-way routes the empty one). Patched: @fastify/express 4.0.14.
import { client } from './_kit.mjs';

export const meta = { playbook: 'fastify-middleware-empty-segment-bypass' };
const USERS = new Map([['token-casey', { name: 'casey', home: 'acme', admins: [] }]]);
const SETTINGS = { acme: 'ACME-ADMIN-SETTINGS-MARKER (sso secret, billing owner)' };

export async function start({ patched }) {
  const { default: Fastify } = await import('fastify');
  const { default: express } = await import('express');
  const { default: fastifyExpress } = await import(patched ? 'fastify-express-4.0.14' : 'fastify-express-4.0.13');
  const app = Fastify();
  // authentication: a global hook, registered before the Express plugin (it is correct)
  app.addHook('onRequest', async (request, reply) => {
    if (request.url === '/api' || request.url === '/api/') return;
    const user = USERS.get(/^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '');
    if (!user) return reply.code(401).send({ error: 'login required' });
    request.raw.user = user;
  });
  await app.register(fastifyExpress);
  // authorization: path-scoped Express middleware (the part the empty segment skips)
  const router = express.Router();
  router.use('/tenants/:tenant/admin', (req, res, next) => {
    if (!req.user.admins.includes(req.params.tenant)) return res.status(403).json({ error: 'tenant admin required' });
    next();
  });
  app.use('/api', router);
  app.get('/api', async () => ({ routes: ['GET /api/me', 'GET /api/tenants/:tenant/admin  (tenant admins only)'] }));
  app.get('/api/me', async (request) => ({ name: request.raw.user.name, homeTenant: request.raw.user.home }));
  app.get('/api/tenants/:tenant/admin', async (request) => {
    const tenant = request.params.tenant || request.raw.user.home;
    return { tenant, settings: SETTINGS[tenant] ?? null };
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  return { url: `http://127.0.0.1:${app.server.address().port}`, close: () => app.close() };
}

export async function verify(base) {
  const http = client(base);
  const token = 'token-casey';
  const nf = await http('GET', '/grimoire-404-probe', { token });
  await http('GET', '/api');
  const me = await http('GET', '/api/me', { token });
  const ctl = await http('GET', '/api/tenants/acme/admin', { token });
  const guessed = await http('GET', '/api/tenants//settings', { token }); // a guessed route: 404 proves nothing
  const hit = await http('GET', '/api/tenants//admin', { token });
  return {
    control: /"message":"Route GET:\/grimoire-404-probe not found"/.test(nf.text) && me.json?.homeTenant === 'acme' && ctl.status === 403,
    controlEvidence: `Fastify 404 ${nf.status}, /api/me home ${me.json?.homeTenant}, /api/tenants/acme/admin ${ctl.status}, guessed //settings ${guessed.status}`,
    ok: hit.status === 200 && hit.text.includes('ACME-ADMIN-SETTINGS-MARKER'),
    evidence: `/api/tenants//admin → ${hit.status}${hit.json?.error ? ` ${hit.json.error}` : ''}`,
    steps: ['fingerprint', 'map-protected-routes', 'empty-segment', 'verify'],
  };
}
