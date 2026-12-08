// Test of the opt-in query log against the COMPILED server (dist/server.js):
//   1. LOID_QUERY_LOG unset: the server writes no file at all.
//   2. LOID_QUERY_LOG set: one JSON line per tool call, zero hits and fingerprint misses
//      flagged, and no secret from a raw_response (credentials, cookies, body past the excerpt)
//      ever reaches the file.
// Usage: node querylog-test.mjs   (after `pnpm --filter loid-mcp build`)
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = join(dirname(fileURLToPath(import.meta.url)), 'dist', 'server.js');
let failed = 0;
const check = (ok, label) => (console.log(`  ${ok ? '✓' : '✖'} ${label}`), ok || failed++);

async function session(env, cwd, calls) {
  const child = spawn(process.execPath, [SERVER], { cwd, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map();
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) !== -1; ) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { const m = JSON.parse(line); pending.get(m.id)?.(m); }
    }
  });
  let next = 1;
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = next++;
    const t = setTimeout(() => reject(new Error(`timeout: ${method}`)), 15_000);
    pending.set(id, (m) => (clearTimeout(t), m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  try {
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'loid-querylog-test', version: '0' } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const results = [];
    for (const [name, args] of calls) results.push(JSON.parse((await rpc('tools/call', { name, arguments: args })).content[0].text));
    return results;
  } finally {
    child.kill();
  }
}

const SECRET = 'sk-live-DO-NOT-LOG-0123456789';
const calls = [
  ['kb_search', { query: 'qqqqzzzz' }], // nothing matches
  ['kb_search', {
    query: 'admin',
    // a response with credentials in headers, and a secret placed past the body excerpt
    raw_response: {
      status: 404,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}`, 'Set-Cookie': `sid=${SECRET}`, Server: 'nginx', 'X-Powered-By': 'Express' },
      body: `{"message":"Route GET:/x not found","error":"Not Found","statusCode":404}${' '.repeat(400)}${SECRET}`,
    },
  }],
  ['kb_match_surface', { raw_response: 'HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\n\r\nhello' }], // no signals
  ['kb_get_playbook', { id: 'hop-by-hop-header-stripping', format: 'outline' }],
];

const dir = mkdtempSync(join(tmpdir(), 'loid-querylog-'));
try {
  // 1. default: silent
  const quiet = join(dir, 'quiet');
  const { LOID_QUERY_LOG: _, ...baseEnv } = process.env;
  await import('node:fs').then((fs) => fs.mkdirSync(quiet));
  await session(baseEnv, quiet, calls);
  check(readdirSync(quiet).length === 0 && readdirSync(dir).length === 1, 'LOID_QUERY_LOG unset: no file written');

  // 2. opt-in
  const log = join(dir, 'queries.jsonl');
  const results = await session({ ...baseEnv, LOID_QUERY_LOG: log }, dir, calls);
  const text = readFileSync(log, 'utf8');
  const lines = text.trim().split('\n').map((l) => JSON.parse(l));
  check(lines.length === 4, `one line per call (${lines.length})`);
  check(lines.map((l) => l.tool).join(',') === 'kb_search,kb_search,kb_match_surface,kb_get_playbook', 'tool names in order');
  check(new Set(lines.map((l) => l.session)).size === 1 && lines.every((l) => l.ts), 'each line carries a timestamp and the session id');
  check(lines[0].zero_hit === true && lines[0].count === 0, 'nonsense query flagged zero_hit');
  check(lines[1].fingerprint_miss === false
    && lines[1].extracted_signals.join() === results[1].extracted_signals.map((x) => x.signal).join(),
    `fingerprinted response: logged signals match the reply (${lines[1].extracted_signals.join(', ')})`);
  check(JSON.stringify(lines[1].top) === JSON.stringify(results[1].rows.map((r) => ({ id: r.id, confidence: r.confidence, fingerprint: r.fingerprint_match !== undefined }))),
    `logged top rows match the reply (${lines[1].top.map((r) => r.id).join(', ')})`);
  check(lines[1].raw_response.stack_headers.server === 'nginx' && lines[1].raw_response.stack_headers['x-powered-by'] === 'Express',
    'stack-identifying header values kept (server, x-powered-by)');
  check(lines[1].raw_response.header_names.includes('authorization') && !('authorization' in lines[1].raw_response.stack_headers),
    'Authorization logged by name only');
  check(!text.includes(SECRET), 'no secret anywhere in the log (credentials, cookies, body past the excerpt)');
  check(lines[2].fingerprint_miss === true, 'plain 200 with no signals flagged fingerprint_miss');
  check(lines[3].id === 'hop-by-hop-header-stripping' && lines[3].found === true, 'kb_get_playbook logged with id and found');
} catch (e) {
  check(false, String(e));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `\n✖ query-log test failed (${failed})` : '\n✓ query-log test passed');
process.exit(failed ? 1 : 0);
