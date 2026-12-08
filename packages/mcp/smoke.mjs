// Smoke test of the COMPILED server: spawn it, speak raw MCP JSON-RPC over stdio (no SDK, no
// tsx), and check the handshake, the tool list and one call per tool. Usage:
//   node smoke.mjs                       # ./dist/server.js
//   node smoke.mjs <command> [args...]   # e.g. an installed bin: loid-mcp
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const PKG_VERSION = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8')).version;

const [cmd, ...args] = process.argv.length > 2
  ? process.argv.slice(2)
  : [process.execPath, join(dirname(fileURLToPath(import.meta.url)), 'dist', 'server.js')];
const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'inherit'] });
const pending = new Map();
let buf = '';
child.stdout.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) !== -1; ) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
  }
});
let next = 1;
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const id = next++;
    const t = setTimeout(() => reject(new Error(`timeout: ${method}`)), 15_000);
    pending.set(id, (m) => (clearTimeout(t), m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
let failed = 0;
const check = (ok, label) => (console.log(`  ${ok ? '✓' : '✖'} ${label}`), ok || failed++);
const call = async (name, a) => JSON.parse((await rpc('tools/call', { name, arguments: a })).content[0].text);

try {
  const init = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'loid-smoke', version: '0' },
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  check(init.serverInfo?.name === 'loid', `initialize → ${init.serverInfo?.name} ${init.serverInfo?.version} (protocol ${init.protocolVersion})`);
  check(init.serverInfo?.version === PKG_VERSION, `server reports version ${init.serverInfo?.version}, package.json says ${PKG_VERSION}`);
  check(typeof init.instructions === 'string' && init.instructions.includes('kb_search'), `initialize sends server instructions (${init.instructions?.length ?? 0} chars)`);
  const { tools } = await rpc('tools/list', {});
  const names = tools.map((t) => t.name).sort().join(',');
  check(names === 'kb_get_playbook,kb_match_surface,kb_search', `tools/list → ${names}`);
  check(tools.every((t) => t.annotations?.readOnlyHint === true), 'every tool is annotated read-only');
  const hiddenOnly = await call('kb_search', { query: 'jwt' });
  check(hiddenOnly.count === 0 && hiddenOnly.textbook_hidden > 0, `kb_search("jwt") hides textbook playbooks by default (${hiddenOnly.textbook_hidden} hidden)`);
  const s = await call('kb_search', { query: 'jwt', include_textbook: true });
  check(s.count > 0, `kb_search("jwt", include_textbook) → ${s.count} rows (the shipped bundle loaded)`);
  const fp = await call('kb_search', {
    query: 'billing',
    raw_response: 'HTTP/1.1 404 Not Found\r\ncontent-type: application/json\r\n\r\n{"message":"Route GET:/x not found","error":"Not Found","statusCode":404}',
  });
  check(fp.rows[0]?.fingerprint_match !== undefined, `kb_search with raw_response → first row ${fp.rows[0]?.id} (fingerprint match)`);
  const m = await call('kb_match_surface', {
    signals: ['web.response.fingerprint.fastify', 'access_control.function_level.scoped_by_path_param'],
  });
  check(m.rows[0]?.id === 'fastify-middleware-empty-segment-bypass', `kb_match_surface(both Fastify signals) → full match ${m.rows[0]?.id}`);
  const pb = await call('kb_get_playbook', { id: s.rows[0].id, format: 'outline' });
  check(typeof pb === 'object' && pb !== null, `kb_get_playbook(${s.rows[0].id}, outline) answers`);
} catch (e) {
  check(false, String(e));
} finally {
  child.kill();
}
console.log(failed ? `\n✖ smoke test failed (${failed})` : '\n✓ smoke test passed');
process.exit(failed ? 1 : 0);
