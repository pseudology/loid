// Verify every reference lab against its playbook (no network beyond 127.0.0.1):
//   1. the playbook exists and names this lab as verified_against.target_lab
//   2. VULNERABLE build: the baseline control is refused and the playbook's technique works
//   3. PATCHED build: the control is still refused and the technique FAILS (negative control)
//   4. every step id verify() reports exercising exists in the playbook
// Run `pnpm validate` first (reads kb-bundle.json).
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const bundle = JSON.parse(readFileSync(join(root, 'kb-bundle.json'), 'utf8'));
const only = process.argv.slice(2);
let failed = 0;
const check = (ok, label) => (console.log(`  ${ok ? '✓' : '✖'} ${label}`), ok || failed++);

const files = readdirSync(here).filter((f) => f.endsWith('.lab.mjs')).sort();
for (const f of files) {
  const lab = await import(pathToFileURL(join(here, f)).href);
  const id = lab.meta?.playbook;
  if (only.length && !only.includes(id)) continue;
  console.log(`\n== ${f}`);
  const pb = bundle.playbooks.find((p) => p.id === id);
  if (!check(!!pb, `playbook '${id}' exists`)) continue;
  const rel = relative(root, join(here, f));
  check(pb.verified_against.target_lab === rel, `playbook's target_lab is ${rel}`);
  const stepIds = new Set(pb.steps.map((s) => s.id));
  if (lab.meta.requires?.includes('docker') && spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
    // a lab on the real software cannot be simulated away: skipping is explicit and still fails
    // unless GRIMOIRE_SKIP_DOCKER=1 says so
    if (process.env.GRIMOIRE_SKIP_DOCKER === '1') console.log('  - skipped: Docker unavailable (GRIMOIRE_SKIP_DOCKER=1)');
    else check(false, 'Docker is required for this lab (set GRIMOIRE_SKIP_DOCKER=1 to skip explicitly)');
    continue;
  }

  for (const patched of [false, true]) {
    const srv = await lab.start({ patched });
    try {
      const r = await lab.verify(srv.url, srv);
      const tag = patched ? 'patched' : 'vulnerable';
      check(r.control === true, `${tag}: baseline control refused (${r.controlEvidence ?? ''})`);
      if (patched) check(r.ok === false, `patched: the technique FAILS (${r.evidence})`);
      else {
        check(r.ok === true, `vulnerable: the technique works (${r.evidence})`);
        const unknown = (r.steps ?? []).filter((s) => !stepIds.has(s));
        check((r.steps ?? []).length > 0 && unknown.length === 0, `verify() followed playbook steps ${(r.steps ?? []).join(' → ')}${unknown.length ? ` (unknown: ${unknown})` : ''}`);
      }
    } catch (e) {
      check(false, `${patched ? 'patched' : 'vulnerable'}: ${e.message}`);
    } finally {
      await srv.close();
    }
  }
}
console.log(failed ? `\n✖ ${failed} reference-lab check(s) failed` : `\n✓ reference labs verified`);
process.exit(failed ? 1 : 0);
