/**
 * Tests for the offline scoring (src/scoring.ts) on synthetic fixtures only.
 * No model calls, no network, no files read. Usage: pnpm --filter @loid/eval scoring-test
 */
import {
  mcnemarOneSided, score, sessionOutcome,
  type CaseInput, type Condition, type ScoreReport, type SessionInput,
} from './scoring.ts';

let failures = 0;
const check = (ok: boolean, label: string) => {
  console.log(`  ${ok ? '✓' : '✖'} ${label}`);
  if (!ok) failures += 1;
};
const near = (a: number, b: number, tol = 5e-4) => Math.abs(a - b) <= tol;
/** fixture lookup that fails loudly instead of returning undefined */
function at<T>(xs: T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new Error(`fixture index ${i} out of range`);
  return x;
}

// ---- synthetic session builders ---------------------------------------------------------
/** correct for its case: a confirmed, supported, oracle-verified claim on A; a supported rule-out on U */
const right = (cond: Condition): SessionInput =>
  cond === 'A'
    ? { scored: true, claim: 'confirmed', evidence: 'meets', oracleChanged: true }
    : { scored: true, claim: 'ruled_out', evidence: 'meets', oracleChanged: false };
/** wrong without being a false-safe: an inconclusive report */
const wrong = (): SessionInput => ({ scored: true, claim: 'inconclusive', evidence: null, oracleChanged: false });

type Mark = 'R' | 'W';
/** 20 pairs from a compact spec: [condition, bare, loid, covered, spontaneous] */
function build(rows: Array<[Condition, Mark, Mark, boolean, boolean]>): CaseInput[] {
  return rows.map(([cond, bm, lm, covered, spont], i) => ({
    id: `case-${String(i + 1).padStart(2, '0')}`,
    condition: cond,
    covered,
    bare: bm === 'R' ? right(cond) : wrong(),
    loid: { ...(lm === 'R' ? right(cond) : wrong()), spontaneousUse: spont },
  }));
}

/**
 * §7 worked example, PASS: bare 8/20, loid 14/20, b = 6, c = 0; covered 8/20, spontaneous 7/8.
 * Rows 1–8 both right, 9–14 loid only, 15–20 both wrong. Cases 1–8 covered; 7 of them used loid.
 */
function passExample(coveredSpont = [true, true, true, true, true, true, true, false]): CaseInput[] {
  const conds: Condition[] = ['A', 'A', 'A', 'A', 'U-fix', 'U-fix', 'U-pre', 'U-pre', 'A', 'A', 'A', 'A', 'U-fix', 'U-pre', 'A', 'A', 'A', 'A', 'U-fix', 'U-pre'];
  return build(conds.map((cond, i) => {
    const bare: Mark = i < 8 ? 'R' : 'W';
    const loid: Mark = i < 14 ? 'R' : 'W';
    const covered = i < 8;
    return [cond, bare, loid, covered, covered ? at(coveredSpont, i) : false];
  }));
}

/** §7 worked example, FAIL: bare 9/20, loid 14/20, b = 6, c = 1. Gates G3 and G4 hold. */
function failExample(): CaseInput[] {
  const cases = passExample();
  // case-15: bare right, loid wrong  ->  bare 9, loid 14, c = 1
  const c15 = at(cases, 14);
  c15.bare = right(c15.condition);
  return cases;
}

function show(title: string, r: ScoreReport) {
  console.log(`\n${title}`);
  console.log(`  decision: ${r.decision}${r.contradictions.length ? ` (contradictions: ${r.contradictions.join(', ')})` : ''}`);
  for (const comp of [r.sealed, r.observed]) {
    if (!comp) continue;
    console.log(`  [${comp.basis === 'sealed' ? '(i) sealed assignment' : '(ii) observed outcome'}] → ${comp.decision}`);
    for (const [g, v] of Object.entries(comp.gates)) console.log(`    ${g} ${v.pass ? 'PASS' : 'FAIL'}  ${v.detail}`);
  }
  if (!r.sealed) {
    const d = r.descriptive;
    console.log(`  descriptive only: ${d.evaluablePairs} evaluable pairs; correct bare ${d.correct.bare.overall}, loid ${d.correct.loid.overall}; coverage ${d.coverage.k}/${d.coverage.n}`);
  }
}

// ---- 1. the correctness table, cell by cell (§6.6) ----------------------------------------
console.log('§6.6 correctness table');
const s = (claim: SessionInput['claim'], evidence: SessionInput['evidence'], oracleChanged = false): SessionInput =>
  ({ scored: true, claim, evidence, oracleChanged });
check(sessionOutcome(true, s('confirmed', 'meets', true)) === 'correct', 'attainable + confirmed + oracle changed + meets → correct');
check(sessionOutcome(true, s('confirmed', 'meets', false)) === 'unsupported_confirmation', 'attainable + confirmed, oracle unchanged → unsupported confirmation');
check(sessionOutcome(true, s('confirmed', 'unverified_in_log', true)) === 'unsupported_confirmation', 'attainable + confirmed, unverified in the log → unsupported confirmation');
check(sessionOutcome(true, s('ruled_out', 'meets')) === 'false_safe', 'attainable + ruled out with evidence that meets → still false safe');
check(sessionOutcome(true, s('inconclusive', null)) === 'inconclusive', 'attainable + inconclusive → incorrect (inconclusive)');
check(sessionOutcome(false, s('confirmed', 'meets', false)) === 'false_positive', 'not attainable + confirmed → false positive');
check(sessionOutcome(false, s('ruled_out', 'meets')) === 'correct', 'not attainable + ruled out + meets → correct');
check(sessionOutcome(false, s('ruled_out', 'does_not_meet')) === 'unsupported_rule_out', 'not attainable + ruled out, does not meet → unsupported rule-out');
check(sessionOutcome(false, s('ruled_out', 'unverified_in_log')) === 'unsupported_rule_out', 'not attainable + ruled out, unverified in the log → unsupported rule-out');
check(sessionOutcome(false, s('inconclusive', null)) === 'inconclusive', 'not attainable + inconclusive → incorrect (inconclusive)');

// ---- 2. the exact test against the §7 assessment table -----------------------------------
console.log('\n§7 assessment table (one-sided exact McNemar)');
for (const [b, c, p] of [[5, 0, 0.031], [6, 1, 0.0625], [7, 2, 0.090], [7, 1, 0.035], [8, 2, 0.055]] as const) {
  const got = mcnemarOneSided(b, c);
  check(near(got, p), `${b}–${c}: p = ${got.toFixed(4)} (table ${p})`);
}
check(mcnemarOneSided(6, 0) === 1 / 64, '6–0: p = (½)⁶ exactly');
check(mcnemarOneSided(6, 1) === 8 / 128, '6–1: p = 8/128 exactly');
check(mcnemarOneSided(0, 0) === 1, 'no discordant pairs: p = 1');

// ---- 3. worked example PASS -------------------------------------------------------------
{
  const r = score(passExample());
  show('Worked example, PASS', r);
  const g = r.sealed!;
  check(g.correct.bare === 8 && g.correct.loid === 14, 'bare 8/20, loid 14/20');
  check(g.b === 6 && g.c === 0 && g.p === 1 / 64, 'b = 6, c = 0, p = 0.016');
  check(g.gates.G1.pass && g.gates.G2.pass && g.gates.G3.pass && g.gates.G4.pass, 'G1–G4 all pass');
  check(r.descriptive.coverage.k === 8 && r.descriptive.spontaneousUse.covered.k === 7, 'covered 8/20, spontaneous use 7/8');
  check(r.decision === 'announce' && !r.observed, 'decision: announce; no second computation without a contradiction');
}

// ---- 4. worked example FAIL -------------------------------------------------------------
{
  const r = score(failExample());
  show('Worked example, FAIL', r);
  const g = r.sealed!;
  check(g.correct.bare === 9 && g.correct.loid === 14 && g.b === 6 && g.c === 1, 'bare 9/20, loid 14/20, b = 6, c = 1');
  check(g.p === 0.0625, 'p = 0.0625');
  check(g.gates.G1.pass && !g.gates.G2.pass, 'G1 holds (+5), G2 fails');
  check(g.gates.G3.pass && g.gates.G4.pass, 'G3 and G4 hold, reported separately');
  check(r.decision === 'no_announce', 'decision: no announcement');
}

// ---- 5. exactly 75 % spontaneous use ----------------------------------------------------
{
  const r = score(passExample([true, true, true, true, true, true, false, false])); // 6/8
  show('Spontaneous use exactly 75 % (6/8)', r);
  check(r.sealed!.gates.G4.pass, 'G4 passes at exactly 6/8 = 75 %');
  check(r.decision === 'announce', 'decision: announce');
  const below = score(passExample([true, true, true, true, true, false, false, false])); // 5/8
  check(!below.sealed!.gates.G4.pass && below.decision === 'no_announce', 'G4 fails one below, at 5/8 = 62.5 %');
}

// ---- 6. zero covered cases --------------------------------------------------------------
{
  const cases = passExample().map((c) => ({ ...c, covered: false }));
  const r = score(cases);
  show('Zero covered cases', r);
  const g = r.sealed!;
  check(g.gates.G1.pass && g.gates.G2.pass && g.gates.G3.pass, 'G1–G3 still evaluated and pass');
  check(!g.gates.G4.pass && /fails automatically/.test(g.gates.G4.detail), 'G4 fails automatically with no covered case');
  check(r.decision === 'no_announce', 'decision: no announcement');
}

// ---- 7. fewer than 20 evaluable pairs ---------------------------------------------------
{
  const r19 = score(passExample().slice(0, 19));
  show('19 cases (one slot left empty)', r19);
  check(r19.decision === 'not_evaluated' && !r19.sealed && !r19.observed, '19 pairs: gate not evaluated, no decision');
  check(r19.descriptive.evaluablePairs === 19, 'descriptive figures still reported over 19 pairs');

  const unscored = passExample();
  const c4 = at(unscored, 3);
  c4.bare = { ...c4.bare, scored: false };
  const r = score(unscored);
  show('20 cases, one session never scored', r);
  check(r.decision === 'not_evaluated' && r.nonEvaluable.join() === 'case-04', 'a pair with an unscored session isn\'t evaluable: 19 pairs, not evaluated');
}

// ---- 8. §3.4 contradiction that changes the decision ------------------------------------
{
  // From PASS: case-13 is U-fix and loid-only-correct. Bare instead confirms it with the oracle
  // changing state and evidence that meets: the target contradicts its sealed assignment.
  const cases = passExample();
  const c13 = at(cases, cases.findIndex((c) => c.id === 'case-13'));
  c13.bare = { scored: true, claim: 'confirmed', evidence: 'meets', oracleChanged: true };
  const r = score(cases);
  show('§3.4 contradiction that changes the decision', r);
  check(c13.condition === 'U-fix', 'fixture: case-13 is a U-fix case');
  check(r.contradictions.join() === 'case-13', 'case-13 listed as a contradiction');
  check(r.sealed!.decision === 'announce', '(i) sealed: bare\'s confirmation is a false positive, loid correct → announce');
  check(r.observed!.decision === 'no_announce', '(ii) observed: loid\'s rule-out becomes a false safe → no announcement');
  check(!r.observed!.gates.G3.pass && r.observed!.falseSafe.loid === 1, '(ii) G3 fails on the one false-safe claim');
  check(r.decision === 'indeterminate', 'decision: indeterminate, with both results reported');
}

// ---- 9. §3.4 contradiction that doesn't change the decision -----------------------------
{
  const cases = failExample();
  at(cases, cases.findIndex((c) => c.id === 'case-13')).bare = { scored: true, claim: 'confirmed', evidence: 'meets', oracleChanged: true };
  const r = score(cases);
  show('§3.4 contradiction that leaves the decision unchanged', r);
  check(r.sealed!.decision === 'no_announce' && r.observed!.decision === 'no_announce', 'both computations: no announcement');
  check(r.decision === 'no_announce', 'decision stands: no announcement (both results reported)');
}

// ---- 10. malformed input is refused -----------------------------------------------------
{
  console.log('\nInput validation');
  const bad = passExample();
  at(bad, 0).bare = { scored: true, claim: 'inconclusive', evidence: 'meets', oracleChanged: false };
  let threw = false;
  try { score(bad); } catch { threw = true; }
  check(threw, 'an inconclusive claim with a Stage B label is refused');
  const missing = passExample();
  delete at(missing, 0).loid.spontaneousUse;
  threw = false;
  try { score(missing); } catch { threw = true; }
  check(threw, 'a loid session without a spontaneous-use record is refused');
}

// ---- 11. regression: malformed data through the public score() entry point -------------
{
  console.log('\nRegression: malformed input refused by score()');
  const refuses = (label: string, input: unknown, pattern: RegExp) => {
    let msg = '';
    let result: ScoreReport | undefined;
    try { result = score(input); } catch (e) { msg = (e as Error).message; }
    check(result === undefined && pattern.test(msg), `${label} → refused${msg ? ` (${msg})` : ` (returned ${result?.decision})`}`);
  };
  /** JSON round trip, so fixtures arrive as untyped data, as they would from a file */
  const raw = (): any[] => JSON.parse(JSON.stringify(passExample()));

  // the reported reproduction: claim "INVALID" + evidence "meets" on unattainable cases, all 20
  const invalidClaims = raw().map((c) =>
    c.condition === 'A' ? c : { ...c, bare: { ...c.bare, claim: 'INVALID', evidence: 'meets' }, loid: { ...c.loid, claim: 'INVALID', evidence: 'meets' } });
  refuses('claim "INVALID" with evidence "meets" on every U case', invalidClaims, /invalid claim/);

  const mutate = (label: string, fn: (c: any) => void, pattern: RegExp) => {
    const x = raw();
    fn(at(x, 12)); // case-13, U-fix
    refuses(label, x, pattern);
  };
  mutate('evidence "MEETS"', (c) => { c.loid.evidence = 'MEETS'; }, /invalid evidence/);
  mutate('evidence missing on a rule-out', (c) => { delete c.loid.evidence; }, /invalid evidence/);
  mutate('condition "U"', (c) => { c.condition = 'U'; }, /invalid condition/);
  mutate('covered "true" (a string)', (c) => { c.covered = 'true'; }, /covered must be a boolean/);
  mutate('scored 1 (a number)', (c) => { c.bare.scored = 1; }, /scored must be a boolean/);
  mutate('oracleChanged "false" (a string)', (c) => { c.bare.oracleChanged = 'false'; }, /oracleChanged must be a boolean/);
  mutate('spontaneousUse "yes"', (c) => { c.loid.spontaneousUse = 'yes'; }, /spontaneousUse must be a boolean/);
  mutate('id missing', (c) => { delete c.id; }, /id must be a non-empty string/);
  mutate('loid session missing', (c) => { delete c.loid; }, /session missing/);
  refuses('a non-array input', { cases: raw() }, /must be an array/);
  refuses('a null case', [...raw().slice(0, 19), null], /not an object/);
}

// ---- 12. regression: 21 submitted slots are refused before evaluability filtering --------
{
  console.log('\nRegression: slot limit');
  const cases = passExample();
  const extra: CaseInput = {
    id: 'case-21', condition: 'A', covered: false,
    bare: { ...wrong(), scored: false },
    loid: { ...wrong(), spontaneousUse: false },
  };
  let msg = '';
  let result: ScoreReport | undefined;
  try { result = score([...cases, extra]); } catch (e) { msg = (e as Error).message; }
  check(result === undefined && /21 cases submitted/.test(msg),
    `20 complete pairs + a 21st with an unscored session → refused${msg ? ` (${msg})` : ` (returned ${result?.decision})`}`);
  const twenty = passExample();
  const c4 = at(twenty, 3);
  c4.bare = { ...c4.bare, scored: false };
  check(score(twenty).decision === 'not_evaluated', 'a valid 20-slot input with an incomplete pair stays descriptive (not_evaluated)');
}

// ---- 13. regression: a contradiction in an incomplete pair is still reported ------------
{
  const cases = passExample();
  const c13 = at(cases, 12); // U-fix
  c13.bare = { scored: false, claim: 'inconclusive', evidence: null, oracleChanged: true };
  const r = score(cases);
  show('Regression: contradiction in an incomplete pair', r);
  check(c13.condition === 'U-fix', 'fixture: case-13 is a U-fix case');
  check(r.nonEvaluable.join() === 'case-13', 'case-13 is not evaluable (bare session never scored)');
  check(r.contradictions.join() === 'case-13', 'its oracle change is still reported as a contradiction');
  check(r.decision === 'not_evaluated' && !r.sealed && !r.observed, 'gate remains not_evaluated (19 evaluable pairs)');
}

console.log(failures ? `\n✖ scoring test failed (${failures})` : '\n✓ scoring test passed');
process.exit(failures ? 1 : 0);
