/**
 * Engine regression checks (no network, no model): strict schema validation, AND-semantics
 * surface matching, the payloads_only verification contract, and handoff clarity.
 * Run: pnpm --filter @grimoire/mcp selftest (needs a compiled kb-bundle.json: pnpm validate).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlaybookSchema, SCHEMA_VERSION, type KbBundle } from '@grimoire/schema';
import { kbGetPlaybook, kbMatchSurface } from './tools.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const bundle = JSON.parse(readFileSync(join(ROOT, 'kb-bundle.json'), 'utf8')) as KbBundle;

let failures = 0;
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? '✓' : '✖'} ${label}`);
  if (!ok) failures += 1;
};

// ── strict validator ──────────────────────────────────────────────────────
console.log('== strict validator');
const good = {
  schema_version: SCHEMA_VERSION,
  id: 'strict-probe',
  title: 't',
  summary: 's',
  category: 'c',
  target: { kind: 'web', base_url_var: 'TARGET_URL' },
  variables: [
    { name: 'TARGET_URL', type: 'uri', external: true },
    { name: 'tok', type: 'token' },
    { name: 'FIXED', constant: true },
  ],
  steps: [{ id: 'a', intent: 'i', impact: 'read_only', consumes: ['TARGET_URL'], captures: [{ name: 'tok' }] }],
  verified_against: { provenance: 'authored_unverified' },
};
check(PlaybookSchema.safeParse(good).success, 'a well-formed playbook passes');

const errorsFor = (mutate: (pb: typeof good & Record<string, unknown>) => void): string[] => {
  const pb = structuredClone(good) as typeof good & Record<string, unknown>;
  mutate(pb);
  const r = PlaybookSchema.safeParse(pb);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};
const rejects = (label: string, pattern: RegExp, mutate: Parameters<typeof errorsFor>[0]) => {
  const errs = errorsFor(mutate);
  check(errs.some((m) => pattern.test(m)), `rejects ${label}${errs.length ? '' : ' (ACCEPTED)'}`);
};
rejects('an unsupported schema_version', /unsupported schema_version/, (pb) => {
  pb.schema_version = '999.0.0';
});
rejects('an undeclared base_url_var', /base_url_var 'NOT_DECLARED' is not a declared/, (pb) => {
  pb.target = { kind: 'web', base_url_var: 'NOT_DECLARED' };
});
rejects('a base_url_var that is not an external uri', /must be declared external: true with type uri/, (pb) => {
  pb.target = { kind: 'web', base_url_var: 'tok' };
});
rejects('consumes of an undeclared variable', /consumes undeclared variable 'UNDECLARED'/, (pb) => {
  pb.steps[0]!.consumes = ['UNDECLARED'];
});
rejects('captures into an undeclared variable', /captures into undeclared variable/, (pb) => {
  pb.steps[0]!.captures = [{ name: 'UNDECLARED_CAPTURE' }];
});
rejects('a capture into a constant', /captures into constant variable 'FIXED'/, (pb) => {
  pb.steps[0]!.captures = [{ name: 'FIXED' }];
});
rejects('lab_verified without a lab reference or date', /lab_verified requires verified_against.target_lab/, (pb) => {
  pb.verified_against = { provenance: 'lab_verified' } as typeof pb.verified_against;
});
rejects('an oast indicator on an undeclared canary', /oast indicator references undeclared variable/, (pb) => {
  (pb.steps[0] as Record<string, unknown>).success_indicators = [
    { kind: 'oast', channel: 'dns', canary_var: 'nope', confidence: 'high' },
  ];
});
check(
  PlaybookSchema.safeParse({
    ...good,
    verified_against: { provenance: 'lab_verified', target_lab: 'local kid-sqli lab', date: '2026-12-06' },
  }).success,
  'lab_verified with target_lab + date passes',
);

// ── kb_match_surface: AND semantics ────────────────────────────────────────
console.log('\n== kb_match_surface');
const kid = kbMatchSurface(bundle, ['auth.jwt.header.kid']);
check(kid.matched === 0, 'one of three required signals is not a match');
const kidPartial = kid.partial_matches.find((p) => p.id === 'jwt-kid-sqli');
check(
  kidPartial !== undefined &&
    kidPartial.missing_signals.includes('auth.jwt.present') &&
    kidPartial.missing_signals.includes('auth.jwt.verification.kid_in_key_lookup'),
  'jwt-kid-sqli is a partial match listing its two missing signals',
);
const all = kbMatchSurface(bundle, [
  'auth.jwt.present',
  'auth.jwt.header.kid',
  'auth.jwt.verification.kid_in_key_lookup',
]);
check(all.matched === 1 && all.rows[0]?.id === 'jwt-kid-sqli', 'all three required signals → exactly jwt-kid-sqli');
check(all.rows[0]?.confidence === 'medium', 'an unverified full match is medium confidence, not high');
const ns = kbMatchSurface(bundle, ['auth.jwt.header']);
check(ns.matched === 0 && ns.partial_matches.length > 0, 'a namespace alone confirms nothing (partials only)');
check(ns.partial_matches.every((p) => p.confidence === 'low'), 'partial matches are low confidence');
const none = kbMatchSurface(bundle, ['cloud.iam.role_assumable']);
check(none.matched === 0 && none.partial_matches.length === 0 && /no matching/.test(none.message ?? ''), 'unrelated signal → explicit no-match');

// ── payloads_only keeps the verification contract ───────────────────────────
console.log('\n== payloads_only');
type View = { steps: Array<Record<string, unknown> & { id: string }> };
const ssrf = kbGetPlaybook(bundle, 'blind-ssrf-oast', 'payloads_only') as unknown as View;
const ids = ssrf.steps.map((s) => s.id);
check(ids.includes('await-callback') && ids.includes('try-alt-scheme'), 'keeps the await-callback and fallback steps');
const wait = ssrf.steps.find((s) => s.id === 'await-callback');
check(typeof wait?.wait === 'string' && /out-of-band/.test(wait.wait as string), 'await-callback carries an explicit wait cue');
check(Array.isArray(wait?.success_indicators), 'keeps success_indicators');
check(ssrf.steps.some((s) => typeof s.notes === 'string'), 'keeps step notes');
const fullSteps = (kbGetPlaybook(bundle, 'blind-ssrf-oast', 'full') as { steps: unknown[] }).steps.length;
check(ssrf.steps.length === fullSteps, `includes every step (${ssrf.steps.length}/${fullSteps})`);

// ── handoffs: {from,to} and precedence ─────────────────────────────────────
console.log('\n== handoffs');
const kidPay = kbGetPlaybook(bundle, 'jwt-kid-sqli', 'payloads_only') as unknown as View;
const np = (kidPay.steps.find((s) => s.next_playbooks)?.next_playbooks ?? []) as Array<{
  playbook_id: string;
  on: string;
  after_local?: string[];
  pass_vars?: Array<{ from: string; to: string }>;
}>;
const toAdmin = np.find((h) => h.playbook_id === 'auth-admin-pivot');
check(
  toAdmin?.pass_vars?.some((p) => p.from === 'forged_jwt' && p.to === 'admin_token') === true,
  'pass_vars keeps the source and target names (forged_jwt → admin_token)',
);
check(toAdmin?.after_local?.[0] === 'done-positive', 'the success handoff runs after the local done-positive verdict');
const none2 = kbGetPlaybook(bundle, 'jwt-alg-none', 'outline') as unknown as View;
const af = (none2.steps.find((s) => s.next_playbooks)?.next_playbooks ?? []) as Array<{ on: string; after_local?: string[] }>;
check(af.find((h) => h.on === 'success')?.after_local?.[0] === 'confirm', 'outline: alg-none hands off after its confirm step');

console.log(failures ? `\n✖ ${failures} check(s) failed` : '\n✓ engine selftest passed');
process.exit(failures ? 1 : 0);
