// Reference lab on the REAL package: hono's cache middleware on /api/*.
// /api/me returns the caller's profile and scopes it with `Vary: Authorization` (no
// Cache-Control: private). Vulnerable: hono 4.12.17, whose cache middleware does not treat
// Vary: Authorization / Vary: Cookie as a reason to skip caching, so the first user's profile
// is cached under the URL and served to the next caller, authenticated or not
// (GHSA-p77w-8qqv-26rm, CVE-2026-44457). Patched: hono 4.12.18.
// Node has no Cache API, so the lab installs a minimal in-memory CacheStorage keyed by URL while
// it runs. That matches the real runtimes here: hono calls match() with a bare URL (no request
// headers), so a stored entry is returned whatever Vary says. The decision to cache is hono's.
import { createRequire } from 'node:module';
import { client, serve } from './_kit.mjs';

export const meta = { playbook: 'cache-key-ignores-user' };
const require = createRequire(import.meta.url);
const USERS = new Map([
  ['token-avery', { name: 'avery', email: 'avery@ridge.example', billing_token: 'AVERY-PRIVATE-MARKER-5e2d' }],
  ['token-blake', { name: 'blake', email: 'blake@ridge.example', billing_token: 'blake-own-token' }],
]);

function memoryCaches() {
  const stores = new Map();
  const keyOf = (req) => (typeof req === 'string' ? req : req.url);
  return {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async match(req) {
          const hit = store.get(keyOf(req));
          return hit ? new Response(hit.body, { status: hit.status, headers: hit.headers }) : undefined;
        },
        async put(req, res) {
          store.set(keyOf(req), { status: res.status, headers: [...res.headers], body: await res.arrayBuffer() });
        },
      };
    },
  };
}

export async function start({ patched }) {
  const v = patched ? 'hono-4.12.18' : 'hono-4.12.17';
  const { Hono } = await import(require.resolve(v));
  const { cache } = await import(require.resolve(`${v}/cache`));
  const previous = globalThis.caches;
  globalThis.caches = memoryCaches();

  let renders = 0;
  const app = new Hono();
  app.use('/api/*', cache({ cacheName: 'ridge-api', wait: true }));
  app.get('/api', (c) => c.json({ routes: ['GET /api/catalog', 'GET /api/me  (login required)'] }));
  app.get('/api/catalog', (c) => {
    c.header('Cache-Control', 'public, max-age=60');
    return c.json({ items: ['basic', 'pro'], render: ++renders });
  });
  app.get('/api/me', (c) => {
    c.header('Vary', 'Authorization');
    const user = USERS.get(/^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1] ?? '');
    if (!user) return c.json({ error: 'login required' }, 401);
    return c.json({ ...user, render: ++renders });
  });

  const srv = await serve(async (req, res, url, raw) => {
    const r = await app.fetch(new Request(`http://ridge.example${req.url}`, { method: req.method, headers: req.headers, body: raw || undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  return {
    url: srv.url,
    close: async () => {
      await srv.close();
      if (previous === undefined) delete globalThis.caches;
      else globalThis.caches = previous;
    },
  };
}

export async function verify(base) {
  const http = client(base);
  await http('GET', '/api');
  // negative control: a genuinely public endpoint is cached on both builds (same render id twice)
  const cat1 = await http('GET', '/api/catalog');
  const cat2 = await http('GET', '/api/catalog');
  // before any warm-up: anonymous is refused
  const anonBefore = await http('GET', '/api/me');
  // context A warms the per-user URL, then context B and an anonymous client ask for it
  const a = await http('GET', '/api/me', { token: 'token-avery' });
  const b = await http('GET', '/api/me', { token: 'token-blake' });
  const anon = await http('GET', '/api/me');
  const leaked = (r) => r.text.includes('AVERY-PRIVATE-MARKER');
  return {
    control:
      cat1.json?.render !== undefined && cat1.json?.render === cat2.json?.render &&
      anonBefore.status === 401 && a.json?.name === 'avery' && /authorization/i.test(a.headers.get('vary') ?? ''),
    controlEvidence: `public /api/catalog render ${cat1.json?.render} then ${cat2.json?.render} (cached), anonymous /api/me before warm-up ${anonBefore.status}, A sees ${a.json?.name} with Vary: ${a.headers.get('vary')}`,
    ok: leaked(b) && leaked(anon) && anon.status === 200,
    evidence: `after A: B gets ${b.json?.name ?? b.status}${leaked(b) ? " (A's profile)" : ''}, anonymous gets ${anon.status}${leaked(anon) ? " (A's profile)" : ''}`,
    steps: ['cache-in-play', 'per-user-routes', 'two-context-test', 'verify'],
  };
}
