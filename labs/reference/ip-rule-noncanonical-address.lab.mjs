// Reference lab on the REAL packages: hono's ipRestriction middleware with @hono/node-server's
// getConnInfo, so the address is the TCP peer address Node reports, not a header.
// /api/* denies a banned network, 127.0.0.0/8 here (the lab client's own range, standing in for
// any IPv4 range an operator blocks). The app listens on "::" (dual-stack, as Node does by default
// when no host is given), so Node reports an IPv4 client as ::ffff:127.0.0.1.
// Vulnerable: hono 4.12.11, which treats any address containing ":" as IPv6 and so never applies
// the IPv4 rule to the mapped form (GHSA-xpcf-pg52-r92g, CVE-2026-39409). Patched: hono 4.12.12.
// The same app is also served on an IPv4-only listener, where the address is plain 127.0.0.1 and
// the rule matches on both builds (the control).
import { createRequire } from 'node:module';
import { client } from './_kit.mjs';

export const meta = { playbook: 'ip-rule-noncanonical-address' };
const require = createRequire(import.meta.url);

const listen = (serve, fetch, hostname) =>
  new Promise((resolve) => {
    const srv = serve({ fetch, port: 0, hostname }, () => resolve(srv));
  });

export async function start({ patched }) {
  const v = patched ? 'hono-4.12.12' : 'hono-4.12.11';
  const { Hono } = await import(require.resolve(v));
  const { ipRestriction } = await import(require.resolve(`${v}/ip-restriction`));
  const { serve } = await import(require.resolve('@hono/node-server'));
  const { getConnInfo } = await import(require.resolve('@hono/node-server/conninfo'));

  const app = new Hono();
  app.get('/', (c) => c.json({ routes: ['GET /whoami', 'GET /api/reports  (blocked networks refused)'] }));
  app.get('/whoami', (c) => c.json({ address: getConnInfo(c).remote.address }));
  app.use('/api/*', ipRestriction(getConnInfo, { denyList: ['127.0.0.0/8'] }));
  app.get('/api/reports', (c) => c.json({ reports: 'IP-RULE-MARKER-41c9', address: getConnInfo(c).remote.address }));

  const dual = await listen(serve, app.fetch, '::');
  const v4 = await listen(serve, app.fetch, '127.0.0.1');
  const close = (s) => new Promise((r) => s.close(() => r()));
  return {
    url: `http://127.0.0.1:${dual.address().port}`,
    ipv4Url: `http://127.0.0.1:${v4.address().port}`,
    close: async () => {
      await close(dual);
      await close(v4);
    },
  };
}

export async function verify(base, lab) {
  const http = client(base);
  const v4 = client(lab.ipv4Url);
  await http('GET', '/');
  const seen = await http('GET', '/whoami');
  const seenV4 = await v4('GET', '/whoami');
  const blockedV4 = await v4('GET', '/api/reports');
  const hit = await http('GET', '/api/reports');
  return {
    control: blockedV4.status === 403 && seenV4.json?.address === '127.0.0.1' && /^::ffff:127\.0\.0\.1$/i.test(seen.json?.address ?? ''),
    controlEvidence: `IPv4-only listener sees ${seenV4.json?.address} and /api/reports is ${blockedV4.status}; the dual-stack listener sees ${seen.json?.address}`,
    ok: hit.status === 200 && hit.text.includes('IP-RULE-MARKER'),
    evidence: `dual-stack /api/reports from ${seen.json?.address} → ${hit.status}`,
    steps: ['ip-rule-in-play', 'address-form', 'noncanonical-variants', 'verify'],
  };
}
