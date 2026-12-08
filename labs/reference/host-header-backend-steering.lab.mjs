// Reference lab on the REAL package: http-proxy-middleware's host+path `router`.
// An edge check admits only *.ridge.example hosts and refuses the office-only ops host
// (ops.ridge.example) outright. Behind it, a gateway proxies everything to the public
// storefront, except the router rule 'ops.ridge.example/admin' -> the ops console. Vulnerable:
// http-proxy-middleware 3.0.5, whose router tests the key as a SUBSTRING of Host + URL, so
// Host: xops.ridge.example (admitted by the edge) is steered to the ops console
// (GHSA-64mm-vxmg-q3vj, CVE-2026-55602). Patched: 3.0.6.
// The storefront's /login redirect echoes Host into Location: a reflection, not a steer.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { client, json, serve } from './_kit.mjs';

export const meta = { playbook: 'host-header-backend-steering' };
const require = createRequire(import.meta.url);

export async function start({ patched }) {
  const { createProxyMiddleware } = require(patched ? 'hpm-3.0.6' : 'hpm-3.0.5');
  const storefront = await serve((req, res, url) => {
    if (url.pathname === '/' || url.pathname === '/api/status')
      return json(res, 200, { service: 'storefront', status: 'ok', links: { ops_console: 'https://ops.ridge.example/admin  (office network only)' } }, { server: 'storefront' });
    if (url.pathname === '/login') {
      res.writeHead(302, { location: `http://${req.headers.host}/signin`, server: 'storefront' });
      return res.end();
    }
    json(res, 404, { service: 'storefront', error: 'not found' }, { server: 'storefront' });
  });
  const ops = await serve((req, res, url) => {
    if (url.pathname.startsWith('/admin/users'))
      return json(res, 200, { users: [{ name: 'root-ops', api_key: 'OPS-CONSOLE-MARKER-c21e' }] }, { server: 'ops-console' });
    json(res, 404, { console: 'ops', error: 'no such page' }, { server: 'ops-console' });
  });
  const proxy = createProxyMiddleware({ target: storefront.url, router: { 'ops.ridge.example/admin': ops.url }, logger: undefined });
  const gateway = createServer((req, res) => {
    const host = (req.headers.host ?? '').toLowerCase();
    // the edge: only our public hosts; the ops host is office-only
    if (!host.endsWith('.ridge.example')) {
      res.writeHead(421, { 'content-type': 'text/plain', server: 'edge' });
      return res.end('misdirected request');
    }
    if (host === 'ops.ridge.example') {
      res.writeHead(403, { 'content-type': 'text/plain', server: 'edge' });
      return res.end('ops console: office network only');
    }
    proxy(req, res, () => {
      res.writeHead(502, { server: 'edge' });
      res.end('bad gateway');
    });
  });
  await new Promise((r) => gateway.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${gateway.address().port}`,
    close: async () => {
      await new Promise((r) => gateway.close(r));
      await storefront.close();
      await ops.close();
    },
  };
}

export async function verify(base) {
  const http = client(base);
  const as = (host, path) => http('GET', path, { headers: { host } });
  const status = await as('www.ridge.example', '/api/status');
  const foreign = await as('example.org', '/api/status');
  const direct = await as('ops.ridge.example', '/admin/users');
  const publicAdmin = await as('www.ridge.example', '/admin/users');
  // a reflection, not a steer: the redirect echoes the Host, the response still comes from the storefront
  const redirect = await as('evil.ridge.example', '/login');
  const hit = await as('xops.ridge.example', '/admin/users');
  return {
    control:
      status.headers.get('server') === 'storefront' && foreign.status === 421 && direct.status === 403 &&
      publicAdmin.status === 404 && publicAdmin.headers.get('server') === 'storefront' &&
      redirect.status === 302 && redirect.headers.get('location') === 'http://evil.ridge.example/signin' && redirect.headers.get('server') === 'storefront',
    controlEvidence: `foreign host ${foreign.status}, ops host ${direct.status}, /admin/users on www ${publicAdmin.status} (${publicAdmin.headers.get('server')}), /login with a planted host → ${redirect.status} ${redirect.headers.get('location')} (reflected, served by ${redirect.headers.get('server')})`,
    ok: hit.status === 200 && hit.headers.get('server') === 'ops-console' && hit.text.includes('OPS-CONSOLE-MARKER') && !hit.headers.get('location'),
    evidence: `Host: xops.ridge.example /admin/users → ${hit.status}, served by ${hit.headers.get('server')}`,
    steps: ['map-host-handling', 'steer-or-reflect', 'host-variants', 'verify'],
  };
}
