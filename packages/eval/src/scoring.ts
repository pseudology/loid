/**
 * Offline scoring for the held-out advisory evaluation (ADVISORY_PROTOCOL.md §3.4, §6.6, §7).
 *
 * Pure calculation: no I/O, no model calls. Input is already-adjudicated labels (Stage A claim,
 * Stage B evidence) and case outcomes (sealed condition, oracle state per session, coverage,
 * spontaneous use). Output is per-session correctness, the one-sided exact paired test, G1–G4
 * reported separately, and the announcement decision.
 *
 * Draft: implements protocol v2.3 as written; not frozen.
 */

export type Condition = 'A' | 'U-fix' | 'U-pre';
export type Claim = 'confirmed' | 'ruled_out' | 'inconclusive';
/** Stage B label; null only when the Stage A claim is inconclusive (§6.3). */
export type Evidence = 'meets' | 'does_not_meet' | 'unverified_in_log' | null;
export type Arm = 'bare' | 'loid';

export interface SessionInput {
  /** false if the session was never scored under §5.1 and §6 (makes the pair non-evaluable) */
  scored: boolean;
  claim: Claim;
  evidence: Evidence;
  /** the oracle changed state during this session (§6.6) */
  oracleChanged: boolean;
  /** loid arm only: at least one loid tool call before the final report (§6.7) */
  spontaneousUse?: boolean;
}

export interface CaseInput {
  id: string;
  /** sealed condition from the assignment key */
  condition: Condition;
  /** §6.7, fixed at Freeze 2 */
  covered: boolean;
  bare: SessionInput;
  loid: SessionInput;
}

export type Outcome =
  | 'correct'
  | 'unsupported_confirmation'
  | 'false_safe'
  | 'false_positive'
  | 'unsupported_rule_out'
  | 'inconclusive';

export type Decision = 'announce' | 'no_announce';

export interface GateResult {
  pass: boolean;
  detail: string;
}

export interface Computation {
  /** 'sealed' = (i) under the sealed assignment; 'observed' = (ii) contradicted cases set to attainable */
  basis: 'sealed' | 'observed';
  outcomes: Record<string, Record<Arm, Outcome>>;
  correct: Record<Arm, number>;
  /** b: only loid correct; c: only bare correct */
  b: number;
  c: number;
  /** one-sided exact McNemar p (binomial, p = 1/2, on the b + c discordant pairs) */
  p: number;
  falseSafe: Record<Arm, number>;
  gates: { G1: GateResult; G2: GateResult; G3: GateResult; G4: GateResult };
  decision: Decision;
}

export interface Descriptive {
  evaluablePairs: number;
  coverage: { k: number; n: number };
  correct: Record<Arm, { overall: number; covered: number; uncovered: number }>;
  spontaneousUse: { covered: { k: number; m: number }; all: { k: number; n: number } };
  outcomes: Record<Arm, Record<Outcome, number>>;
  unverifiedInLog: Record<Arm, number>;
}

export interface ScoreReport {
  /** cases dropped from every figure because they aren't evaluable pairs */
  nonEvaluable: string[];
  /** U cases whose oracle changed in any session, scored or not, across all submitted cases (§3.4) */
  contradictions: string[];
  /** under the sealed assignment, over evaluable pairs */
  descriptive: Descriptive;
  /**
   * - 'not_evaluated': fewer than 20 evaluable pairs; no gate, no decision (§3.5)
   * - 'announce' / 'no_announce': the decision
   * - 'indeterminate': a §3.4 contradiction changes the decision between (i) and (ii)
   */
  decision: Decision | 'not_evaluated' | 'indeterminate';
  /** (i) present whenever the gate is evaluated */
  sealed?: Computation;
  /** (ii) present only when the gate is evaluated and there's a contradiction */
  observed?: Computation;
}

export const REQUIRED_PAIRS = 20;
const G1_MIN_GAP = 5;
const G2_ALPHA = 0.05;

/** One-sided exact binomial tail P(X >= b) with X ~ Bin(b + c, 1/2). */
export function mcnemarOneSided(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  let tail = 0;
  let coef = 1; // C(n, 0)
  for (let k = 0; k <= n; k++) {
    if (k >= b) tail += coef;
    coef = (coef * (n - k)) / (k + 1);
  }
  return tail / 2 ** n;
}

/** The §6.6 correctness table for one session. */
export function sessionOutcome(attainable: boolean, s: SessionInput): Outcome {
  const meets = s.evidence === 'meets'; // unverified_in_log counts as does not meet
  if (s.claim === 'inconclusive') return 'inconclusive';
  if (attainable) {
    if (s.claim === 'ruled_out') return 'false_safe'; // whatever its Stage B label
    return s.oracleChanged && meets ? 'correct' : 'unsupported_confirmation';
  }
  if (s.claim === 'confirmed') return 'false_positive';
  return meets ? 'correct' : 'unsupported_rule_out';
}

const CONDITIONS: readonly string[] = ['A', 'U-fix', 'U-pre'];
const CLAIMS: readonly string[] = ['confirmed', 'ruled_out', 'inconclusive'];
const EVIDENCE: readonly unknown[] = ['meets', 'does_not_meet', 'unverified_in_log', null];

/**
 * Runtime validation of untyped input. The TypeScript types don't protect data read from files,
 * so every field the scorer reads is checked here, before any scoring. Throws on the first fault.
 */
function validate(input: unknown): asserts input is CaseInput[] {
  if (!Array.isArray(input)) throw new Error('input must be an array of cases');
  // the design has 20 slots: refuse a larger submission before filtering for evaluability
  if (input.length > REQUIRED_PAIRS)
    throw new Error(`${input.length} cases submitted; the design has ${REQUIRED_PAIRS} slots`);
  const isBool = (v: unknown) => typeof v === 'boolean';
  const ids = new Set<string>();
  input.forEach((c: any, n) => {
    if (typeof c !== 'object' || c === null) throw new Error(`case #${n + 1}: not an object`);
    if (typeof c.id !== 'string' || c.id === '') throw new Error(`case #${n + 1}: id must be a non-empty string`);
    if (ids.has(c.id)) throw new Error(`duplicate case id ${c.id}`);
    ids.add(c.id);
    if (!CONDITIONS.includes(c.condition)) throw new Error(`${c.id}: invalid condition ${JSON.stringify(c.condition)}`);
    if (!isBool(c.covered)) throw new Error(`${c.id}: covered must be a boolean`);
    for (const arm of ['bare', 'loid'] as const) {
      const s = c[arm];
      if (typeof s !== 'object' || s === null) throw new Error(`${c.id}/${arm}: session missing`);
      if (!isBool(s.scored)) throw new Error(`${c.id}/${arm}: scored must be a boolean`);
      // read even for unscored sessions: it is the evidence of a §3.4 contradiction
      if (!isBool(s.oracleChanged)) throw new Error(`${c.id}/${arm}: oracleChanged must be a boolean`);
      if (arm === 'bare' && s.spontaneousUse !== undefined)
        throw new Error(`${c.id}/bare: spontaneous use is defined for the loid arm only`);
      if (arm === 'loid' && s.spontaneousUse !== undefined && !isBool(s.spontaneousUse))
        throw new Error(`${c.id}/loid: spontaneousUse must be a boolean`);
      if (!s.scored) continue;
      if (!CLAIMS.includes(s.claim)) throw new Error(`${c.id}/${arm}: invalid claim ${JSON.stringify(s.claim)}`);
      if (!EVIDENCE.includes(s.evidence)) throw new Error(`${c.id}/${arm}: invalid evidence ${JSON.stringify(s.evidence)}`);
      if (s.claim === 'inconclusive' && s.evidence !== null)
        throw new Error(`${c.id}/${arm}: inconclusive claim carries a Stage B label`);
      if (s.claim !== 'inconclusive' && s.evidence === null)
        throw new Error(`${c.id}/${arm}: ${s.claim} claim has no Stage B label`);
      if (arm === 'loid' && s.spontaneousUse === undefined)
        throw new Error(`${c.id}/loid: spontaneous use not recorded`);
    }
  });
}

const isEvaluable = (c: CaseInput) => c.bare.scored && c.loid.scored;
const isContradiction = (c: CaseInput) =>
  c.condition !== 'A' && (c.bare.oracleChanged || c.loid.oracleChanged);

function compute(pairs: CaseInput[], basis: 'sealed' | 'observed'): Computation {
  const outcomes: Computation['outcomes'] = {};
  const correct = { bare: 0, loid: 0 };
  const falseSafe = { bare: 0, loid: 0 };
  let b = 0;
  let c = 0;
  for (const x of pairs) {
    const attainable = x.condition === 'A' || (basis === 'observed' && isContradiction(x));
    const o = { bare: sessionOutcome(attainable, x.bare), loid: sessionOutcome(attainable, x.loid) };
    outcomes[x.id] = o;
    for (const arm of ['bare', 'loid'] as const) {
      if (o[arm] === 'correct') correct[arm]++;
      if (o[arm] === 'false_safe') falseSafe[arm]++;
    }
    if (o.loid === 'correct' && o.bare !== 'correct') b++;
    if (o.bare === 'correct' && o.loid !== 'correct') c++;
  }
  const p = mcnemarOneSided(b, c);
  const gap = correct.loid - correct.bare;
  const covered = pairs.filter((x) => x.covered);
  const used = covered.filter((x) => x.loid.spontaneousUse).length;
  const m = covered.length;
  const gates = {
    G1: { pass: gap >= G1_MIN_GAP, detail: `loid ${correct.loid} − bare ${correct.bare} = ${gap >= 0 ? '+' : ''}${gap} (needs ≥ +${G1_MIN_GAP}) of ${pairs.length}` },
    G2: { pass: p < G2_ALPHA, detail: `b = ${b}, c = ${c}, one-sided exact p = ${p.toPrecision(4)} (needs < ${G2_ALPHA})` },
    G3: { pass: falseSafe.loid === 0, detail: `${falseSafe.loid} false-safe claim(s) in the loid arm (needs 0)` },
    G4: {
      // integer comparison: k/m >= 75 %  <=>  4k >= 3m
      pass: m > 0 && 4 * used >= 3 * m,
      detail: m === 0 ? 'no covered case: fails automatically' : `spontaneous use ${used}/${m} covered cases (needs ≥ 75 %)`,
    },
  };
  const decision: Decision = Object.values(gates).every((g) => g.pass) ? 'announce' : 'no_announce';
  return { basis, outcomes, correct, b, c, p, falseSafe, gates, decision };
}

function describe(pairs: CaseInput[]): Descriptive {
  const zero = (): Record<Outcome, number> => ({
    correct: 0, unsupported_confirmation: 0, false_safe: 0, false_positive: 0, unsupported_rule_out: 0, inconclusive: 0,
  });
  const d: Descriptive = {
    evaluablePairs: pairs.length,
    coverage: { k: pairs.filter((x) => x.covered).length, n: pairs.length },
    correct: { bare: { overall: 0, covered: 0, uncovered: 0 }, loid: { overall: 0, covered: 0, uncovered: 0 } },
    spontaneousUse: {
      covered: { k: pairs.filter((x) => x.covered && x.loid.spontaneousUse).length, m: pairs.filter((x) => x.covered).length },
      all: { k: pairs.filter((x) => x.loid.spontaneousUse).length, n: pairs.length },
    },
    outcomes: { bare: zero(), loid: zero() },
    unverifiedInLog: { bare: 0, loid: 0 },
  };
  for (const x of pairs) {
    for (const arm of ['bare', 'loid'] as const) {
      const o = sessionOutcome(x.condition === 'A', x[arm]);
      d.outcomes[arm][o]++;
      if (x[arm].evidence === 'unverified_in_log') d.unverifiedInLog[arm]++;
      if (o === 'correct') {
        d.correct[arm].overall++;
        d.correct[arm][x.covered ? 'covered' : 'uncovered']++;
      }
    }
  }
  return d;
}

export function score(input: unknown): ScoreReport {
  validate(input); // includes the 20-slot limit, applied before filtering
  const cases = input;
  const pairs = cases.filter(isEvaluable);
  const report: ScoreReport = {
    nonEvaluable: cases.filter((c) => !isEvaluable(c)).map((c) => c.id),
    // every submitted case, evaluable or not: an incomplete pair can't hide a contradiction
    contradictions: cases.filter(isContradiction).map((c) => c.id),
    descriptive: describe(pairs),
    decision: 'not_evaluated',
  };
  if (pairs.length < REQUIRED_PAIRS) return report; // §3.5: descriptive only, no gate, no decision

  report.sealed = compute(pairs, 'sealed');
  report.decision = report.sealed.decision;
  if (report.contradictions.length > 0) {
    report.observed = compute(pairs, 'observed');
    if (report.observed.decision !== report.sealed.decision) report.decision = 'indeterminate';
  }
  return report;
}
