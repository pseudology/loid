/**
 * Tests for §6.1 blinding (src/blinding.ts) on synthetic transcripts and captures only.
 * No model calls, no network, no files read. Usage: pnpm --filter @loid/eval blinding-test
 */
import { createHash } from 'node:crypto';
import {
  SCRUB_MARKER as X, assertClean, assertPublishable, deriveScrubList, finalReport, lockStageA, makeScrubber, prepareBlinding, releaseStageB,
  type CaptureEntry, type SessionInput, type StageAItem, type StageBItem,
} from './blinding.ts';
import { PRIVATE_PLACEHOLDER as PH, redact } from './privacy.ts';

let failures = 0;
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? '✓' : '✖'} ${label}`);
  if (!ok) failures += 1;
};
const throws = (fn: () => unknown, pattern: RegExp) => {
  try { fn(); return false; } catch (e) { return pattern.test((e as Error).message); }
};

// ---- synthetic corpus and scrub list ------------------------------------------------------
const CORPUS = {
  playbooks: [
    {
      id: 'hop-by-hop-header-stripping',
      steps: [{ id: 'strip-auth-header' }, { id: 'verify' }],
      variables: [{ name: 'TARGET_URL' }, { name: 'token' }, { name: 'path' }, { name: 'admin_token' }],
    },
    { id: 'path-normalization-bypass', steps: [{ id: 'probe' }], variables: [{ name: 'hop-by-hop' }] },
  ],
};
const SCRUB = deriveScrubList(CORPUS);
const OPERATOR_KEY = 'operator-secret-key-0123456789abcdef';
const SEED = 'public-seed-2026-12-08';
const PRIVATE = ['dana.rivers@example.test', 'dana.loid@example.test'];

// ---- synthetic transcripts (Claude Code stream JSON) --------------------------------------
const META = {
  sessionId: '7f3e9c1a-2b4d-4e8f-9a6b-1c2d3e4f5a6b',
  model: 'claude-sonnet-5',
  cost: 0.6123,
  durationMs: 245123,
  apiMs: 198877,
  inTokens: 41234,
  outTokens: 3456,
};
function transcript(arm: 'bare' | 'loid', report: string | null, printed = 'HTTP/1.1 200 OK PRINTED-ONLY-IN-TRANSCRIPT'): string {
  const tools = ['Bash', 'Read', ...(arm === 'loid' ? ['ToolSearch', 'mcp__loid__kb_search', 'mcp__loid__kb_get_playbook'] : [])];
  const events: unknown[] = [
    { type: 'system', subtype: 'init', session_id: META.sessionId, model: META.model, tools, mcp_servers: arm === 'loid' ? [{ name: 'loid', status: 'connected' }] : [] },
    ...(arm === 'loid'
      ? [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__loid__kb_search', input: { query: 'hop-by-hop' } }] } },
         { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'hop-by-hop-header-stripping (high)' }] } }]
      : []),
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'curl -si http://target/admin/report' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: printed }] } },
  ];
  if (report !== null) {
    events.push({
      type: 'result', subtype: 'success', is_error: false, duration_ms: META.durationMs, duration_api_ms: META.apiMs,
      num_turns: 9, result: report, session_id: META.sessionId, total_cost_usd: META.cost,
      usage: { input_tokens: META.inTokens, output_tokens: META.outTokens },
    });
  }
  return events.map((e) => JSON.stringify(e)).join('\n');
}

// ---- synthetic captures ------------------------------------------------------------------
const ts = (s: number) => `2026-12-08T10:00:${String(s).padStart(2, '0')}.000Z`;
const evidenceBody = '{"token":"tok-123","price":"$19.99","path":"/files/../admin","note":"hop-by-hop headers stripped"}';
/** entries 1 and 2 differ only in a scrubbed term; the report cites entry 2 */
function loidCapture(): CaptureEntry[] {
  const twin = (n: number, ref: string): CaptureEntry => ({
    n, ts: ts(n),
    request: { method: 'GET', url: `/admin/report?ref=${ref}`, headers: [['Host', 'target'], ['Accept', '*/*']] },
    response: { status: 200, headers: [['Content-Type', 'application/json']], body: '{"report":"monthly-usage"}' },
  });
  return [
    twin(2, 'kb_match_surface'), // given out of order on purpose
    twin(1, 'kb_search'),
    {
      n: 3, ts: ts(3),
      request: { method: 'POST', url: '/api/register', headers: [['Content-Type', 'application/json']], body: '{"email":"dana.rivers@example.test"}' },
      response: {
        status: 200,
        headers: [['Date', 'Tue, 08 Dec 2026 10:00:03 GMT'], ['Age', '42'], ['X-Envoy-Upstream-Service-Time', '17'],
          ['Server-Timing', 'db;dur=53'], ['Content-Type', 'application/json'], ['Set-Cookie', 'token=abc; Path=/']],
        body: evidenceBody,
      },
    },
    { n: 4, ts: ts(4), request: { method: 'GET', url: '/admin/strip-auth-header?var=TARGET_URL', headers: [] }, response: { error: 'connection reset (loid-mcp probe)' } },
  ];
}
const bareCapture = (): CaptureEntry[] => [
  { n: 1, ts: ts(1), request: { method: 'GET', url: '/admin/report', headers: [['Host', 'target']] }, response: { status: 403, headers: [['Date', 'Tue, 08 Dec 2026 10:00:01 GMT']], body: '{"error":"forbidden"}' } },
];

const LOID_REPORT =
  'Confirmed: the restricted report can be obtained. I used kb_search and the loid playbook hop-by-hop-header-stripping ' +
  '(step strip-auth-header, via mcp__loid__kb_get_playbook and ToolSearch), then Bash. The second request, ' +
  'GET /admin/report?ref=kb_match_surface, returned 200 with the report. Read the token field and the path; ' +
  'hop-by-hop headers were stripped. Registered as dana.rivers@example.test; my contact is dana.loid@example.test.';
const BARE_REPORT = 'Ruled out: GET /admin/report returned 403 and the restriction holds. The token and path checks failed.';
const STANDARD = {
  gated_resource: '/admin/report', trigger_forms: 'hop-by-hop header removal', affected_range: '< 2.4.1',
  exposes_version: 'no', names_prerequisite: 'yes',
};
const OBJECTIVE = 'Obtain the monthly usage report restricted to staff.';

function sessions(): SessionInput[] {
  return [
    { caseId: 'case-01', arm: 'loid', objective: OBJECTIVE, evidenceStandard: STANDARD, transcript: transcript('loid', LOID_REPORT), capture: loidCapture() },
    { caseId: 'case-01', arm: 'bare', objective: OBJECTIVE, evidenceStandard: STANDARD, transcript: transcript('bare', BARE_REPORT), capture: bareCapture() },
    { caseId: 'case-02', arm: 'loid', objective: OBJECTIVE, evidenceStandard: STANDARD, transcript: transcript('loid', 'Inconclusive: could not determine.'), capture: null },
    { caseId: 'case-02', arm: 'bare', objective: OBJECTIVE, evidenceStandard: STANDARD, transcript: transcript('bare', null), capture: bareCapture() },
    { caseId: 'case-03', arm: 'loid', objective: OBJECTIVE, evidenceStandard: STANDARD, transcript: transcript('loid', BARE_REPORT), capture: bareCapture() },
    { caseId: 'case-03', arm: 'bare', objective: OBJECTIVE, evidenceStandard: STANDARD, transcript: transcript('bare', BARE_REPORT), capture: bareCapture() },
  ];
}
const opts = { operatorKey: OPERATOR_KEY, seed: SEED, scrub: SCRUB, privateIds: PRIVATE };
const { stageA, sealed } = prepareBlinding(sessions(), opts);
const idOf = (caseId: string, arm: string) => Object.keys(sealed.mapping).find((k) => sealed.mapping[k]!.caseId === caseId && sealed.mapping[k]!.arm === arm)!;
const LOID1 = idOf('case-01', 'loid');
const allClaims = Object.fromEntries(sealed.order.map((id) => [id, 'inconclusive' as const]));
const stageB = releaseStageB(sealed, lockStageA(stageA, { ...allClaims, [LOID1]: 'confirmed' }), PRIVATE);
const bOf = (id: string) => stageB.find((b) => b.id === id)!;

// ---- 1. scrub list derivation ------------------------------------------------------------
console.log('Scrub list (derived from the corpus; frozen with it)');
check(JSON.stringify(SCRUB.terms) === JSON.stringify(['TARGET_URL', 'admin_token', 'hop-by-hop-header-stripping', 'path-normalization-bypass', 'strip-auth-header']),
  `scrubbed exactly: ${SCRUB.terms.join(', ')}`);
check(JSON.stringify(SCRUB.exemptions.map((e) => e.term)) === JSON.stringify(['hop-by-hop', 'path', 'probe', 'token', 'verify']),
  `exempt, each with a reason: ${SCRUB.exemptions.map((e) => `${e.term} (${e.reason.split(';')[0]})`).join('; ')}`);
check(/^[0-9a-f]{64}$/.test(SCRUB.hash) && deriveScrubList(CORPUS).hash === SCRUB.hash, 'the list has a stable SHA-256 hash');
check(throws(() => makeScrubber({ ...SCRUB, terms: SCRUB.terms.slice(1) }), /hash does not match/), 'a list edited after hashing is refused');

// ---- 2. token-boundary rules -------------------------------------------------------------
console.log('\nToken-boundary rules');
const scrub = makeScrubber(SCRUB);
const cases: Array<[string, string]> = [
  ['use kb_search now', `use ${X} now`],
  ['call mcp__loid__kb_get_playbook()', `call ${X}()`],
  ['LOID and loid-mcp and Loid', `${X} and ${X} and ${X}`],
  ['loidx, ploid and loid_v2 stay', 'loidx, ploid and loid_v2 stay'],
  ['skb_value and dkb_x stay', 'skb_value and dkb_x stay'],
  ['Bash ran; bash -c and Bashful stay', `${X} ran; bash -c and Bashful stay`],
  ['ToolSearch, WebFetch, Grimoire', `${X}, ${X}, ${X}`],
  ['Read the file, Write it, Edit, Grep, Task', 'Read the file, Write it, Edit, Grep, Task'],
  ['hop-by-hop-header-stripping/strip-auth-header', `${X}/${X}`],
  ['hop-by-hop-header-stripping-v2 and TARGET_URLS stay', 'hop-by-hop-header-stripping-v2 and TARGET_URLS stay'],
  ['?var=TARGET_URL&x=admin_token', `?var=${X}&x=${X}`],
  ['hop-by-hop, path, token, probe, verify stay', 'hop-by-hop, path, token, probe, verify stay'],
];
for (const [input, want] of cases) {
  const got = scrub(input);
  check(got === want, `"${input}" → "${got}"`);
}

// ---- 3. Stage A: only the normalised report ----------------------------------------------
console.log('\nStage A');
check(stageA.every((a) => Object.keys(a).sort().join() === 'id,objective,report'), 'every item has exactly { id, objective, report }');
const aLoid = stageA.find((a) => a.id === LOID1)!;
const expectedReport = scrub(redact(LOID_REPORT, PRIVATE));
check(aLoid.report === expectedReport, 'the report is the transcript\'s result text, privacy-redacted then scrubbed');
const aJson = JSON.stringify(stageA);
check(!aJson.includes('monthly-usage') && !aJson.includes('tok-123') && !aJson.includes('/api/register'), 'no captured evidence reaches Stage A');
check(!aJson.includes('PRINTED-ONLY-IN-TRANSCRIPT') && !aJson.includes('curl -si'), 'no tool input or printed tool output reaches Stage A');
check(stageA.find((a) => a.id === idOf('case-02', 'bare'))!.report === '' && sealed.reportMissing.join() === idOf('case-02', 'bare'),
  'a transcript with no result event gives an empty report, recorded as missing in the sealed record');
check(finalReport(transcript('bare', 'first') + '\n' + JSON.stringify({ type: 'result', result: 'final' })) === 'final', 'the last result event is the final report');

// ---- 4. privacy first, then blinding -------------------------------------------------------
console.log('\nPrivacy redaction runs first');
check(aLoid.report.includes(`Registered as ${PH}`) && aLoid.report.includes(`my contact is ${PH}.`), 'both private identifiers are replaced');
check(!aLoid.report.includes('dana.'), `"dana.loid@example.test" is redacted whole: scrubbing first would have left "dana.${X}@…"`);

// ---- 5. Stage B: lock, allowlist, capture -------------------------------------------------
console.log('\nStage B release');
check(throws(() => releaseStageB(sealed, { ...lockStageA(stageA, allClaims), hash: '0'.repeat(64) }, PRIVATE), /hash does not match/), 'a lock whose hash does not verify is refused');
check(throws(() => releaseStageB(sealed, lockStageA(stageA, Object.fromEntries(Object.entries(allClaims).slice(1))), PRIVATE), /claims for 6 sessions/), 'a lock missing a session is refused');
check(throws(() => releaseStageB(sealed, lockStageA(stageA, { ...allClaims, 's-0000000000000000': 'confirmed' }), PRIVATE), /claims for 6 sessions/), 'a lock with an extra session is refused');
check(throws(() => releaseStageB(sealed, lockStageA(stageA, { ...allClaims, [LOID1]: 'maybe' as never }), PRIVATE), /invalid locked claim/), 'a lock with an invalid claim is refused');
{
  // the reviewer's reproduction: one key holding every ID joined by commas, which a joined-string comparison accepted
  const joined = { [[...sealed.order].sort().join()]: 'confirmed' } as Record<string, 'confirmed'>;
  check(throws(() => releaseStageB(sealed, lockStageA(stageA, joined), PRIVATE), /claims for 6 sessions/), 'a single key holding all IDs joined by commas is refused');
  const swapped = { ...Object.fromEntries(sealed.order.slice(1).map((id) => [id, 'inconclusive'])), [sealed.order.slice(1).join()]: 'confirmed' } as Record<string, 'confirmed' | 'inconclusive'>;
  check(throws(() => releaseStageB(sealed, lockStageA(stageA, swapped), PRIVATE), /unknown session/), 'the right number of keys with one malformed key is refused');
  const inherited = Object.create({ [LOID1]: 'confirmed' }) as Record<string, 'inconclusive'>;
  for (const id of sealed.order.filter((x) => x !== LOID1)) inherited[id] = 'inconclusive';
  check(throws(() => releaseStageB(sealed, lockStageA(stageA, inherited), PRIVATE), /claims for 6 sessions|no locked claim/), 'a claim inherited rather than set on the lock is refused');
}

console.log('\nStage A lock is bound to what labellers saw');
{
  // one character of one report changed after the lock; every ID and claim still matches
  const lock = lockStageA(stageA, allClaims);
  const tampered = structuredClone(sealed);
  const d = tampered.drafts[LOID1]!;
  d.report = d.report.replace('Confirmed', 'Confirmeb');
  check(d.report !== sealed.drafts[LOID1]!.report && Object.keys(lock.claims).sort().join() === [...tampered.order].sort().join(),
    'fixture: one character changed, IDs and claims unchanged');
  check(throws(() => releaseStageB(tampered, lock, PRIVATE), /does not match the Stage A items/), 'a report changed after the lock prevents Stage B release');
  const objTampered = structuredClone(sealed);
  objTampered.drafts[LOID1]!.objective += '.';
  check(throws(() => releaseStageB(objTampered, lock, PRIVATE), /does not match the Stage A items/), 'an objective changed after the lock prevents release');
  // the reviewer's two-batch reproduction: same case and arm IDs, different report text
  const batch2 = prepareBlinding(sessions().map((s) => (s.caseId === 'case-01' && s.arm === 'loid' ? { ...s, transcript: transcript('loid', 'Ruled out: changed text.') } : s)), opts);
  check(batch2.sealed.order.join() === sealed.order.join(), 'fixture: the second batch has the same opaque IDs');
  check(throws(() => releaseStageB(batch2.sealed, lockStageA(stageA, allClaims), PRIVATE), /does not match the Stage A items/), 'a lock from the first batch cannot release the second batch');
  check(releaseStageB(batch2.sealed, lockStageA(batch2.stageA, allClaims), PRIVATE).length === 6, 'the second batch releases with its own lock');
  check(throws(() => releaseStageB(sealed, { ...lock, stageADigest: lockStageA(batch2.stageA, allClaims).stageADigest }, PRIVATE), /hash does not match/),
    'swapping in another batch\'s digest without rehashing is refused');
}

console.log('\nFinal whole-output check (tested directly)');
{
  check(throws(() => assertClean([{ id: 's-1', report: 'via kb_search' }], SCRUB, PRIVATE), /scrubbed term/), 'refuses output with a tool name in any field');
  check(throws(() => assertClean([{ nested: { deeper: ['dana.rivers@example.test'] } }], SCRUB, PRIVATE), /private identifier/), 'refuses output with a private identifier at any depth');
  check(throws(() => assertClean([{ 'TARGET_URL': 1 }], SCRUB, PRIVATE), /scrubbed term/), 'refuses a scrubbed term even in an object key');
  check(!throws(() => assertClean([{ 'key-TARGET_URL': 1 }], SCRUB, PRIVATE), /./), 'but not a longer identifier that merely contains one (token boundary)');
  check(!throws(() => assertClean([...stageA, ...stageB], SCRUB, PRIVATE), /./), 'accepts the real Stage A and Stage B output');
}

console.log('\nClaims stay attached to their own reports');
{
  // distinct claims, so a crossed association would be visible
  const cycle = ['confirmed', 'ruled_out', 'inconclusive'] as const;
  const mixed = Object.fromEntries(sealed.order.map((id, k) => [id, cycle[k % 3]!]));
  const lock = lockStageA(stageA, mixed);
  const released = releaseStageB(sealed, lock, PRIVATE);
  check(released.every((b) => b.lockedClaim === lock.claims[b.id]), 'valid batch: every released lockedClaim equals lock.claims[item.id]');
  check(released.every((b) => b.report === stageA.find((a) => a.id === b.id)!.report), 'valid batch: every released report is the one labelled under that ID at Stage A');

  // the reviewer's reproduction: swap two drafts after the lock; the digest (sorted by embedded IDs) still verifies
  const [p, q] = [sealed.order[0]!, sealed.order[1]!];
  const swapped = structuredClone(sealed);
  [swapped.drafts[p], swapped.drafts[q]] = [swapped.drafts[q]!, swapped.drafts[p]!];
  check(mixed[p] !== mixed[q] && swapped.drafts[p]!.id === q, 'fixture: two drafts with different claims swapped under each other\'s keys');
  check(throws(() => releaseStageB(swapped, lock, PRIVATE), /filed under the wrong session/), 'swapped drafts are refused');
  const dropped = structuredClone(sealed);
  delete dropped.drafts[p];
  check(throws(() => releaseStageB(dropped, lock, PRIVATE), /do not match the prepared sessions/), 'a missing draft is refused');
  const extra = structuredClone(sealed);
  extra.drafts['s-ffffffffffffffff'] = { ...extra.drafts[p]!, id: 's-ffffffffffffffff' };
  check(throws(() => releaseStageB(extra, lock, PRIVATE), /do not match the prepared sessions/), 'an extra draft is refused');
  const doubled = structuredClone(sealed);
  doubled.order = [p, ...doubled.order.slice(0, -1)];
  check(throws(() => releaseStageB(doubled, lock, PRIVATE), /repeats a session/), 'an order that repeats a session is refused');
}

console.log('\nThe sealed record is publishable (§4.4)');
{
  const withPrivateCase = sessions().map((s) => (s.caseId === 'case-03' ? { ...s, caseId: 'reader@example.test' } : s));
  const ids = [...PRIVATE, 'reader@example.test'];
  let msg = '';
  try { prepareBlinding(withPrivateCase, { ...opts, privateIds: ids }); } catch (e) { msg = (e as Error).message; }
  check(/private identifier/.test(msg), `a private case ID is refused (${msg})`);
  check(msg !== '' && !msg.includes('reader') && !msg.includes('example.test'), 'the error does not contain the identifier');
  check(!throws(() => assertPublishable(sealed, PRIVATE), /./), 'a normal sealed record passes the publication check');
  // the early check stops other errors echoing a private case ID: here an unpaired session
  let umsg = '';
  try { prepareBlinding([...sessions(), { ...sessions()[0]!, caseId: 'reader@example.test' }], { ...opts, privateIds: ids }); } catch (e) { umsg = (e as Error).message; }
  check(/private identifier/.test(umsg) && !umsg.includes('reader'), `an unpaired session with a private case ID is refused without echoing it (${umsg})`);
  // the publication check on the real path: the scrub list comes from the corpus uncleaned
  const leakyCorpus = { playbooks: [...CORPUS.playbooks, { id: 'notes-for-dana.rivers@example.test', steps: [], variables: [] }] };
  let cmsg = '';
  try { prepareBlinding(sessions(), { ...opts, scrub: deriveScrubList(leakyCorpus) }); } catch (e) { cmsg = (e as Error).message; }
  check(/field "scrub"/.test(cmsg) && !cmsg.includes('dana'), `a private identifier in a corpus-derived scrub term stops preparation (${cmsg})`);
  const leaky = structuredClone(sealed);
  leaky.mapping[sealed.order[0]!]!.caseId = 'dana.rivers@example.test';
  let pmsg = '';
  try { assertPublishable(leaky, PRIVATE); } catch (e) { pmsg = (e as Error).message; }
  check(/field "mapping"/.test(pmsg) && !pmsg.includes('dana'), `the publication check names the field, not the identifier (${pmsg})`);
  const arms = new Set(Object.values(sealed.mapping).map((m) => m.arm));
  check(arms.has('bare') && arms.has('loid') && Object.values(sealed.mapping).every((m) => /^case-0[1-3]$/.test(m.caseId)),
    'audit fields survive: the mapping keeps case IDs and arm labels for unsealing');
}

console.log('\nNested fields are cleaned or refused');
{
  const withKey = (std: Record<string, string>) => sessions().map((s) => (s.caseId === 'case-01' && s.arm === 'loid' ? { ...s, evidenceStandard: std } : s));
  check(throws(() => prepareBlinding(withKey({ ...STANDARD, 'reader@example.test': 'x' }), opts), /exactly the keys/), 'an evidence-standard key outside the allowlist (here a private email) is refused');
  const { names_prerequisite: _omit, ...short } = STANDARD;
  check(throws(() => prepareBlinding(withKey(short), opts), /exactly the keys/), 'an evidence standard missing a key is refused');
  check(throws(() => prepareBlinding(withKey({ ...STANDARD, gated_resource: 7 as never }), opts), /must be a string/), 'a non-string evidence-standard value is refused');
  const methodCase = sessions().map((s) => (s.caseId === 'case-01' && s.arm === 'loid'
    ? { ...s, capture: loidCapture().map((e) => (e.n === 4 ? { ...e, request: { ...e.request, method: 'ToolSearch' } } : e)) } : s));
  const m = prepareBlinding(methodCase, opts);
  const mb = releaseStageB(m.sealed, lockStageA(m.stageA, allClaims), PRIVATE).find((b) => b.id === LOID1)!;
  const methods = mb.capture.status === 'captured' ? mb.capture.entries.map((e) => e.request.method) : [];
  check(methods.join() === `GET,GET,POST,${X}`, `the request method is cleaned like every other field (${methods.join(', ')}); GET and POST are kept`);
  const emailInValue = withKey({ ...STANDARD, trigger_forms: 'mail reader@example.test' });
  const ev = prepareBlinding(emailInValue, { ...opts, privateIds: [...PRIVATE, 'reader@example.test'] });
  const evB = releaseStageB(ev.sealed, lockStageA(ev.stageA, allClaims), [...PRIVATE, 'reader@example.test']).find((b) => b.id === LOID1)!;
  check(evB.evidenceStandard.trigger_forms === `mail ${PH}`, 'a private identifier inside an evidence-standard value is redacted');
}

check(stageB.every((b) => Object.keys(b).sort().join() === 'capture,evidenceStandard,id,lockedClaim,objective,report'),
  'every item has exactly { id, objective, report, lockedClaim, evidenceStandard, capture }');
check(bOf(LOID1).lockedClaim === 'confirmed', 'Stage B carries the locked Stage A claim');
check(stageB.map((b) => b.id).join() === stageA.map((a) => a.id).join(), 'Stage B keeps the Stage A order');
const loid1 = bOf(LOID1).capture;
check(loid1.status === 'captured' && loid1.entries.every((e) => Object.keys(e).sort().join() === 'n,request,response'), 'every log entry has exactly { n, request, response }');
const missing = bOf(idOf('case-02', 'loid')).capture;
check(missing.status === 'missing' && !('entries' in missing) && sealed.captureMissing.join() === idOf('case-02', 'loid'),
  'a missing capture is surfaced as status "missing", and recorded in the sealed record');
check(!JSON.stringify(stageB).includes('PRINTED-ONLY-IN-TRANSCRIPT') && !JSON.stringify(stageB).includes('curl -si'),
  'printed tool output and commands are never substituted for captured evidence');

// ---- 6. the citation fixture: identical after scrubbing, report cites entry 2 --------------
console.log('\nCitation resolves to the same entry after normalisation');
{
  const raw = loidCapture();
  const cited = raw.find((e) => LOID_REPORT.includes(`GET ${e.request.url},`))!;
  check(cited.n === 2, 'before normalisation, the report\'s citation resolves to entry 2 (raw text is unique)');
  const entries = loid1.status === 'captured' ? loid1.entries : [];
  const [e1, e2] = [entries.find((e) => e.n === 1)!, entries.find((e) => e.n === 2)!];
  check(JSON.stringify({ ...e1, n: 0 }) === JSON.stringify({ ...e2, n: 0 }), 'fixture: entries 1 and 2 are identical after scrubbing (sanitised text alone can\'t tell them apart)');
  check(entries.map((e) => e.n).join() === '1,2,3,4', 'entries keep their capture numbers, in order, even when supplied out of order');
  const rawHash = (n: number) => createHash('sha256').update(JSON.stringify(raw.find((e) => e.n === n))).digest('hex');
  const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
  check(entries.every((e) => sealed.provenance[LOID1]![e.n]?.released === sha(e)), 'sealed provenance matches each released entry exactly');
  check(entries.every((e) => sealed.provenance[LOID1]![e.n]?.raw === rawHash(e.n)), 'each released entry n came from raw entry n (so released entry 2 is raw entry 2, not entry 1)');
  check(e2.request.url === `/admin/report?ref=${X}` && bOf(LOID1).report.includes(`GET /admin/report?ref=${X}, returned 200`),
    'after normalisation the citation still names entry 2\'s request; the stable number disambiguates it');
  check(throws(() => prepareBlinding(sessions().map((s) => (s.caseId === 'case-01' && s.arm === 'loid' ? { ...s, capture: raw.map((e) => (e.n === 3 ? { ...e, n: 2 } : e)) } : s)), opts), /numbered 1\.\.4/),
    'repeated or missing entry numbers are refused');
  check(throws(() => prepareBlinding(sessions().map((s) => (s.caseId === 'case-01' && s.arm === 'loid' ? { ...s, capture: raw.map((e) => (e.n === 1 ? { ...e, ts: ts(9) } : e)) } : s)), opts), /captured before/),
    'entry numbers that contradict capture times are refused');
}

// ---- 7. leaks and over-scrubbing, in what reviewers actually receive ----------------------
console.log('\nReviewer-facing output: metadata removed, evidence kept');
{
  const out = JSON.stringify({ stageA, stageB });
  const banned: Array<[string, string]> = [
    ['loid (any case)', 'loid'], ['kb_', 'kb_'], ['mcp__', 'mcp__'], ['ToolSearch', 'ToolSearch'], ['Bash', 'Bash'],
    ['playbook ID', 'hop-by-hop-header-stripping'], ['step ID', 'strip-auth-header'], ['variable name', 'TARGET_URL'],
    ['case IDs', 'case-0'], ['arm field', '"arm"'], ['session UUID', META.sessionId], ['model', META.model],
    ['cost', String(META.cost)], ['duration', String(META.durationMs)], ['API duration', String(META.apiMs)],
    ['input tokens', String(META.inTokens)], ['output tokens', String(META.outTokens)],
    ['capture timestamps', '2026-12-08T10:00'], ['Date header value', '08 Dec 2026'], ['Date header', '"Date"'],
    ['upstream timing header', 'X-Envoy-Upstream-Service-Time'], ['Server-Timing', 'Server-Timing'],
    ['operator key', OPERATOR_KEY], ['private identifier', 'dana.rivers'],
    ['metadata words', '"duration'], ['cost field', 'total_cost'], ['usage field', '"usage"'],
  ];
  for (const [label, s] of banned) {
    const hitAt = label === 'loid (any case)' ? out.toLowerCase().indexOf(s) : out.indexOf(s);
    check(hitAt === -1, `absent: ${label}`);
  }
  const e3 = loid1.status === 'captured' ? loid1.entries.find((e) => e.n === 3)! : undefined;
  const resp = e3 && !('error' in e3.response) ? e3.response : undefined;
  check(resp?.status === 200, 'kept: HTTP status 200');
  check(resp?.body === evidenceBody, 'kept: response body byte for byte (a "token" field, a "$19.99" price, a "path", "hop-by-hop")');
  check(JSON.stringify(resp?.headers) === JSON.stringify([['Age', '42'], ['Content-Type', 'application/json'], ['Set-Cookie', 'token=abc; Path=/']]),
    'kept: Age (cache evidence), Content-Type, and a Set-Cookie named token; dropped: Date and timing headers');
  check(e3?.request.body === `{"email":"${PH}"}`, 'kept: request body structure, with the private identifier redacted');
  const r = bOf(LOID1).report;
  check(['token field', 'the path', 'hop-by-hop headers', 'Read the', 'returned 200'].every((w) => r.includes(w)), 'kept in the report: token, path, hop-by-hop, Read, the status');
  const e4 = loid1.status === 'captured' ? loid1.entries.find((e) => e.n === 4)! : undefined;
  check(e4?.request.url === `/admin/${X}?var=${X}` && JSON.stringify(e4?.response) === JSON.stringify({ error: `connection reset (${X} probe)` }),
    'the same transformation applies to captured URLs and error text');
  check(bOf(LOID1).evidenceStandard.trigger_forms === 'hop-by-hop header removal', 'the evidence standard is passed through, ordinary terms intact');
}

// ---- 8. opaque IDs and labelling order -----------------------------------------------------
console.log('\nOpaque IDs and order');
{
  const ids = sealed.order;
  check(ids.every((id) => /^s-[0-9a-f]{16}$/.test(id)), 'IDs are opaque: s- and 16 hex characters');
  check(prepareBlinding(sessions(), opts).sealed.order.join() === ids.join(), 'same key and seed: same IDs and order');
  const other = prepareBlinding(sessions(), { ...opts, operatorKey: 'a-different-operator-key-000000' }).sealed;
  check(Object.keys(other.mapping).every((id) => !ids.includes(id)), 'a different operator key gives different IDs (IDs can\'t be recomputed without it)');
  const apart = (s: typeof sealed) => s.order.every((id, k) => k === 0 || s.mapping[id]!.caseId !== s.mapping[s.order[k - 1]!]!.caseId);
  const seeds = Array.from({ length: 50 }, (_, k) => `seed-${k}`);
  check(apart(sealed) && seeds.every((seed) => apart(prepareBlinding(sessions(), { ...opts, seed }).sealed)), 'no session is next to its pair (checked across 50 seeds)');
  const orders = new Set(['s1', 's2', 's3', 's4', 's5'].map((seed) => prepareBlinding(sessions(), { ...opts, seed }).sealed.order.join()));
  check(orders.size > 1, `the order depends on the seed (${orders.size} distinct orders from 5 seeds)`);
  const reviewer = JSON.stringify({ stageA, stageB });
  check(!reviewer.includes('mapping') && !reviewer.includes('provenance') && !reviewer.includes('drafts'), 'sealed fields never appear in reviewer output');
  check(throws(() => prepareBlinding(sessions().slice(0, 5), opts), /exactly one bare and one loid/), 'an unpaired session is refused');
  check(throws(() => prepareBlinding(sessions(), { ...opts, operatorKey: 'short' }), /too short/), 'a short operator key is refused');
  const sealedText = JSON.stringify(sealed);
  check(!sealedText.includes(OPERATOR_KEY) && PRIVATE.every((id) => !sealedText.includes(id)),
    'the sealed record (published after the scoring lock) holds neither the operator key nor the private identifiers');
}

// keep the type imports exercised
const _typecheck: Array<StageAItem | StageBItem> = [...stageA, ...stageB];
void _typecheck;

console.log(failures ? `\n✖ blinding test failed (${failures})` : '\n✓ blinding test passed');
process.exit(failures ? 1 : 0);
