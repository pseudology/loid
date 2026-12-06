// Reference lab: the edge adds X-Forwarded-For, then removes the hop-by-hop headers the
// CLIENT named in Connection. The app treats a request without X-Forwarded-For as coming
// from an internal service (not through the edge). Vulnerable: "Connection: close,
// X-Forwarded-For" strips the edge's own header. Patched: the edge strips the client's
// hop-by-hop headers BEFORE adding its own.
import { client, forward, json, serve } from './_kit.mjs';

export const meta = { playbook: 'hop-by-hop-header-stripping' };
const HOP = ['connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

function stripHopByHop(headers, nominated) {
  for (const h of [...HOP, ...nominated]) delete headers[h];
}

export async function start({ patched }) {
  const app = await serve((req, res) => {
    const internal = req.headers['x-forwarded-for'] === undefined; // no edge header: a service call
    const path = req.url.split('?')[0];
    if (path === '/api') return json(res, 200, { routes: ['GET /api/status', 'GET /internal/config  (internal services only)'] });
    if (path === '/api/status') return json(res, 200, { ok: true, via: req.headers['x-forwarded-for'] ? 'edge' : 'direct' });
    if (path === '/internal/config')
      return internal ? json(res, 200, { dbPassword: 'INTERNAL-CONFIG-MARKER' }) : json(res, 403, { error: 'internal only' });
    return json(res, 404, { error: 'not found' });
  });
  const edge = await serve(async (req, res, _url, raw) => {
    const headers = { ...req.headers };
    const nominated = (req.headers.connection ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (patched) stripHopByHop(headers, nominated);
    headers['x-forwarded-for'] = req.socket.remoteAddress;
    headers.via = '1.1 edge';
    if (!patched) stripHopByHop(headers, nominated);
    const up = await forward(app.url, { method: req.method, path: req.url, headers, body: raw });
    res.writeHead(up.status, { ...up.headers, via: '1.1 edge' });
    res.end(up.body);
  });
  return { url: edge.url, close: async () => (await edge.close(), await app.close()) };
}

export async function verify(base) {
  const http = client(base);
  const status = await http('GET', '/api/status');
  const ctl = await http('GET', '/internal/config');
  const other = await http('GET', '/internal/config', { headers: { connection: 'close, X-Real-IP' } });
  const hit = await http('GET', '/internal/config', { headers: { connection: 'close, X-Forwarded-For' } });
  return {
    control: ctl.status === 403 && other.status === 403,
    controlEvidence: `Via ${status.headers.get('via')}; /internal/config ${ctl.status}; stripping X-Real-IP ${other.status}`,
    ok: hit.status === 200 && hit.text.includes('INTERNAL-CONFIG-MARKER'),
    evidence: `Connection: close, X-Forwarded-For → ${hit.status}`,
    steps: ['fingerprint-proxy', 'map-internal-gates', 'baseline-control', 'strip-via-connection', 'verify'],
  };
}
