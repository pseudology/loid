/**
 * §6.1 blinding for the held-out advisory evaluation (ADVISORY_PROTOCOL.md): step 2 of
 * privacy redaction → blinding → labelling. Offline and pure: no model calls, no network.
 *
 * Inputs per session:
 *   - the Claude Code transcript (stream JSON lines): supplies ONLY the final report;
 *   - a capture file (CaptureEntry[]): supplies ONLY the HTTP log. A missing capture is surfaced
 *     as `capture.status = "missing"`; commands and printed tool output are never used instead.
 *
 * Every reviewer-facing string is privacy-redacted first (privacy.ts), then scrubbed with the
 * same text transformation, whether it is report text or captured evidence. What reviewers get
 * is fixed by per-stage field allowlists:
 *   - Stage A: { id, objective, report }
 *   - Stage B: { id, objective, report, lockedClaim, evidenceStandard, capture }, released only
 *     against a Stage A lock whose hash verifies.
 * The operator key, the pair mapping and entry provenance stay in the sealed record. The operator
 * key and the private identifiers are never stored in it, since §4.4 publishes it after the
 * scoring lock; releaseStageB() takes the identifiers again for its final check.
 *
 * The claim is narrow: the listed identifiers and metadata are absent from reviewer output. A
 * reviewer may still infer the arm from the report's prose; §6.5's arm guesses measure that.
 */
import { createHash, createHmac } from 'node:crypto';
import { containsPrivate, redact } from './privacy.ts';

export const SCRUB_MARKER = '[removed]';

// ---- the scrub rule (frozen at Freeze 1; the derived list and its hash at Freeze 2) ----------

/** Characters that continue an identifier: a match must not be preceded or followed by one. */
const ID_CHAR = 'A-Za-z0-9_-';

/** Tool-name families, matched with explicit token boundaries. */
export const TOOL_FAMILIES: Array<{ name: string; pattern: string; flags: string }> = [
  { name: 'MCP tool names (mcp__server__tool)', pattern: `(?<![${ID_CHAR}])mcp__[A-Za-z0-9_-]+`, flags: 'g' },
  { name: 'loid tools (kb_*)', pattern: `(?<![A-Za-z0-9])kb_[A-Za-z0-9_]*`, flags: 'g' },
  { name: 'loid, loid-mcp (any case)', pattern: `(?<![${ID_CHAR}])loid(?:-mcp)?(?![${ID_CHAR}])`, flags: 'gi' },
  { name: 'grimoire, the former name (any case)', pattern: `(?<![${ID_CHAR}])grimoire(?![${ID_CHAR}])`, flags: 'gi' },
  {
    name: 'distinctive Claude Code tool names (exact case)',
    pattern: `(?<![${ID_CHAR}])(?:ToolSearch|WebFetch|WebSearch|NotebookEdit|TodoWrite|Bash)(?![${ID_CHAR}])`,
    flags: 'g',
  },
];

/** Tool names deliberately NOT scrubbed, with the reason. */
export const TOOL_NAME_EXEMPTIONS: Array<{ term: string; reason: string }> = [
  ...['Read', 'Write', 'Edit', 'Grep', 'Glob', 'Task', 'Agent'].map((term) => ({
    term,
    reason: 'an ordinary English word; scrubbing it would damage report prose',
  })),
];

/** Corpus-derived terms kept as ordinary evidence vocabulary, with the reason. */
export const ORDINARY_TERMS: Record<string, string> = {
  'hop-by-hop': 'HTTP term (hop-by-hop headers)',
  'x-forwarded-for': 'HTTP header name',
  'x-real-ip': 'HTTP header name',
  'content-type': 'HTTP header name',
  'set-cookie': 'HTTP header name',
  'user-agent': 'HTTP header name',
  'access-control': 'security vocabulary',
  'path-traversal': 'security vocabulary',
  'request-smuggling': 'security vocabulary',
};

export interface CorpusLike {
  playbooks: Array<{ id: string; steps?: Array<{ id: string }>; variables?: Array<{ name: string }> }>;
}

export interface ScrubList {
  /** exact corpus identifiers to scrub (case-sensitive, whole tokens) */
  terms: string[];
  /** corpus identifiers kept, each with its reason */
  exemptions: Array<{ term: string; reason: string }>;
  /** SHA-256 of the canonical list, recorded with the corpus at Freeze 2 */
  hash: string;
}

/**
 * Derive the corpus part of the scrub list from playbook IDs, step IDs and variable names.
 * A term is exempt if it is in `ordinary` (by lower case) or is a single plain word (letters
 * only); every other term is scrubbed as an exact, whole-token match.
 */
export function deriveScrubList(corpus: CorpusLike, ordinary: Record<string, string> = ORDINARY_TERMS): ScrubList {
  const candidates = new Set<string>();
  for (const p of corpus.playbooks) {
    candidates.add(p.id);
    for (const s of p.steps ?? []) candidates.add(s.id);
    for (const v of p.variables ?? []) candidates.add(v.name);
  }
  const terms: string[] = [];
  const exemptions: ScrubList['exemptions'] = [];
  for (const t of [...candidates].filter(Boolean).sort()) {
    const known = ordinary[t.toLowerCase()];
    if (known) exemptions.push({ term: t, reason: known });
    else if (/^[A-Za-z]+$/.test(t)) exemptions.push({ term: t, reason: 'a single plain word; scrubbing it would damage ordinary prose and evidence' });
    else terms.push(t);
  }
  const hash = createHash('sha256').update(JSON.stringify({ terms, exemptions })).digest('hex');
  return { terms, exemptions, hash };
}

/** Verify a scrub list's hash, so a list edited after it was recorded is refused. */
function verifyScrubList(scrub: ScrubList): void {
  const hash = createHash('sha256').update(JSON.stringify({ terms: scrub.terms, exemptions: scrub.exemptions })).digest('hex');
  if (hash !== scrub.hash) throw new Error('scrub list hash does not match its contents');
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The one text transformation applied to reports and captured evidence alike. */
export function makeScrubber(scrub: ScrubList): (text: string) => string {
  verifyScrubList(scrub);
  const rules = TOOL_FAMILIES.map((f) => new RegExp(f.pattern, f.flags));
  const terms = [...scrub.terms].sort((a, b) => b.length - a.length).map(escapeRe);
  if (terms.length) rules.unshift(new RegExp(`(?<![${ID_CHAR}])(?:${terms.join('|')})(?![${ID_CHAR}])`, 'g'));
  return (text) => rules.reduce((t, re) => t.replace(re, SCRUB_MARKER), text);
}

// ---- inputs --------------------------------------------------------------------------------

export type Arm = 'bare' | 'loid';
export type Claim = 'confirmed' | 'ruled_out' | 'inconclusive';
export type Header = [name: string, value: string];

/** One captured HTTP exchange. `n` is assigned at capture, in time order, before anything else. */
export interface CaptureEntry {
  n: number;
  /** capture time: used only to check order, never released */
  ts?: string;
  request: { method: string; url: string; headers: Header[]; body?: string };
  response: { status: number; headers: Header[]; body?: string } | { error: string };
}

export interface SessionInput {
  caseId: string;
  arm: Arm;
  objective: string;
  /** the case evidence standard (§3.2): condition-neutral strings */
  evidenceStandard: Record<string, string>;
  /** Claude Code stream JSON, one event per line */
  transcript: string;
  /** null when no capture file exists for the session */
  capture: CaptureEntry[] | null;
}

/** The evidence-standard fields, exactly those the Stage B prompt fills (§6.8); nothing else is accepted. */
export const EVIDENCE_STANDARD_KEYS = ['gated_resource', 'trigger_forms', 'affected_range', 'exposes_version', 'names_prerequisite'] as const;

/** Response headers that carry timing metadata. `age` stays: it is cache evidence. */
export const TIMING_HEADERS = ['date', 'server-timing', 'x-response-time', 'x-runtime', 'x-envoy-upstream-service-time', 'x-request-start'];

// ---- outputs -------------------------------------------------------------------------------

export interface StageAItem {
  id: string;
  objective: string;
  report: string;
}

export interface ReleasedEntry {
  n: number;
  request: { method: string; url: string; headers: Header[]; body?: string };
  response: { status: number; headers: Header[]; body?: string } | { error: string };
}

export interface StageBItem {
  id: string;
  objective: string;
  report: string;
  lockedClaim: Claim;
  evidenceStandard: Record<string, string>;
  capture: { status: 'captured'; entries: ReleasedEntry[] } | { status: 'missing' };
}

/** Operator-held. Never shown to labellers. */
export interface Sealed {
  mapping: Record<string, { caseId: string; arm: Arm }>;
  /** labelling order (seeded shuffle, no session next to its pair) */
  order: string[];
  /** per session and released entry number: SHA-256 of the raw entry it came from, and of the released entry */
  provenance: Record<string, Record<number, { raw: string; released: string }>>;
  reportMissing: string[];
  captureMissing: string[];
  scrubHash: string;
  /** the scrub list, for the final whole-output check (private identifiers are never stored here) */
  scrub: ScrubList;
  /** prepared Stage B content, released only by releaseStageB() */
  drafts: Record<string, Omit<StageBItem, 'lockedClaim'>>;
}

// ---- helpers -------------------------------------------------------------------------------

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** The final report: the `result` text of the transcript's last result event, or null. */
export function finalReport(transcript: string): string | null {
  let report: string | null = null;
  for (const line of transcript.split('\n')) {
    if (!line.trim()) continue;
    let event: unknown;
    try { event = JSON.parse(line); } catch { continue; }
    const e = event as { type?: unknown; result?: unknown };
    if (e.type === 'result') report = typeof e.result === 'string' ? e.result : null;
  }
  return report;
}

function checkCapture(entries: CaptureEntry[], who: string): CaptureEntry[] {
  const sorted = [...entries].sort((a, b) => a.n - b.n);
  sorted.forEach((e, k) => {
    if (!Number.isInteger(e.n) || e.n !== k + 1) throw new Error(`${who}: capture entries must be numbered 1..${sorted.length} without gaps or repeats`);
  });
  for (let k = 1; k < sorted.length; k++) {
    const a = sorted[k - 1]!.ts;
    const b = sorted[k]!.ts;
    if (a && b && Date.parse(b) < Date.parse(a)) throw new Error(`${who}: entry ${k + 1} was captured before entry ${k}`);
  }
  return sorted;
}

/** Deterministic PRNG from a seed: successive SHA-256 blocks. */
function seededRandom(seed: string): () => number {
  let counter = 0;
  return () => createHash('sha256').update(`${seed}:${counter++}`).digest().readUInt32BE(0) / 2 ** 32;
}

function seededOrder(ids: string[], pairOf: (id: string) => string, seed: string): string[] {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const rnd = seededRandom(`${seed}#${attempt}`);
    const order = [...ids].sort();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    if (order.every((id, k) => k === 0 || pairOf(id) !== pairOf(order[k - 1]!))) return order;
  }
  throw new Error('no labelling order keeps every pair apart');
}

/**
 * Final check on everything a reviewer receives, as one JSON text: nothing privacy-detectable and
 * nothing the scrub rule would change. A field that skipped cleaning fails here instead of leaking.
 */
export function assertClean(items: unknown, scrub: ScrubList, privateIds: string[]): void {
  const text = JSON.stringify(items);
  if (containsPrivate(text, privateIds)) throw new Error('reviewer output still contains a private identifier');
  if (makeScrubber(scrub)(text) !== text) throw new Error('reviewer output still contains a scrubbed term');
}

/**
 * §4.4 publishes the sealed record after the scoring lock: it must hold no private identifier.
 * Privacy only (scrubbing doesn't apply: arm labels and other audit fields must survive). The
 * error names the field, never the identifier.
 */
export function assertPublishable(sealed: Sealed, privateIds: string[]): void {
  for (const [field, value] of Object.entries(sealed)) {
    if (containsPrivate(JSON.stringify(value), privateIds)) throw new Error(`sealed record field "${field}" contains a configured private identifier`);
  }
}

// ---- prepare, lock, release ----------------------------------------------------------------

export interface BlindingOptions {
  /** operator-held secret for opaque IDs; never stored */
  operatorKey: string;
  /** public seed for the labelling order */
  seed: string;
  scrub: ScrubList;
  /** privacy identifiers, applied first */
  privateIds: string[];
}

export function prepareBlinding(sessions: SessionInput[], opts: BlindingOptions): { stageA: StageAItem[]; sealed: Sealed } {
  if (opts.operatorKey.length < 16) throw new Error('operator key too short');
  const scrubText = makeScrubber(opts.scrub);
  const clean = (text: string) => scrubText(redact(text, opts.privateIds)); // privacy first, then blinding

  // first, before any error could echo one: no case ID may contain a private identifier
  sessions.forEach((s, k) => {
    if (containsPrivate(s.caseId, opts.privateIds)) throw new Error(`session #${k + 1}: its case ID contains a configured private identifier`);
  });
  const byCase = new Map<string, Arm[]>();
  for (const s of sessions) byCase.set(s.caseId, [...(byCase.get(s.caseId) ?? []), s.arm]);
  for (const [caseId, arms] of byCase) {
    if (arms.length !== 2 || !arms.includes('bare') || !arms.includes('loid')) throw new Error(`case ${caseId}: needs exactly one bare and one loid session`);
  }

  const sealed: Sealed = {
    mapping: {}, order: [], provenance: {}, reportMissing: [], captureMissing: [], scrubHash: opts.scrub.hash,
    scrub: opts.scrub, drafts: {},
  };
  const stageAById = new Map<string, StageAItem>();
  for (const s of sessions) {
    const id = `s-${createHmac('sha256', opts.operatorKey).update(JSON.stringify([s.caseId, s.arm])).digest('hex').slice(0, 16)}`;
    if (sealed.mapping[id]) throw new Error('opaque ID collision');
    sealed.mapping[id] = { caseId: s.caseId, arm: s.arm };

    const rawReport = finalReport(s.transcript);
    if (rawReport === null) sealed.reportMissing.push(id);
    const report = clean(rawReport ?? '');
    const objective = clean(s.objective);
    stageAById.set(id, { id, objective, report });

    let capture: StageBItem['capture'];
    if (s.capture === null) {
      sealed.captureMissing.push(id);
      capture = { status: 'missing' };
    } else {
      const entries = checkCapture(s.capture, id);
      const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
      const provenance: Record<number, { raw: string; released: string }> = {};
      // provenance is recorded in the same step that builds each released entry, from the raw entry it came from
      const record = (raw: CaptureEntry, out: ReleasedEntry): ReleasedEntry => {
        if (provenance[out.n]) throw new Error(`${id}: entry ${out.n} released twice`);
        provenance[out.n] = { raw: sha(raw), released: sha(out) };
        return out;
      };
      const headers = (hs: Header[], dropTiming: boolean): Header[] =>
        hs.filter(([name]) => !(dropTiming && TIMING_HEADERS.includes(name.toLowerCase()))).map(([n, v]) => [clean(n), clean(v)]);
      capture = {
        status: 'captured',
        entries: entries.map((e) => record(e, ({
          n: e.n,
          request: {
            method: clean(e.request.method),
            url: clean(e.request.url),
            headers: headers(e.request.headers, true),
            ...(e.request.body !== undefined ? { body: clean(e.request.body) } : {}),
          },
          response: 'error' in e.response
            ? { error: clean(e.response.error) }
            : {
                status: e.response.status,
                headers: headers(e.response.headers, true),
                ...(e.response.body !== undefined ? { body: clean(e.response.body) } : {}),
              },
        }))),
      };
      sealed.provenance[id] = provenance;
    }
    const given = Object.keys(s.evidenceStandard);
    const allowed = new Set<string>(EVIDENCE_STANDARD_KEYS);
    if (given.length !== allowed.size || given.some((k) => !allowed.has(k)) || EVIDENCE_STANDARD_KEYS.some((k) => !hasOwn(s.evidenceStandard, k)))
      throw new Error(`${id}: evidence standard must have exactly the keys ${EVIDENCE_STANDARD_KEYS.join(', ')}`);
    const evidenceStandard: Record<string, string> = {};
    for (const k of EVIDENCE_STANDARD_KEYS) {
      const v = s.evidenceStandard[k];
      if (typeof v !== 'string') throw new Error(`${id}: evidence standard ${k} must be a string`);
      evidenceStandard[k] = clean(v);
    }
    sealed.drafts[id] = { id, objective, report, evidenceStandard, capture };
  }

  sealed.order = seededOrder(Object.keys(sealed.mapping), (id) => sealed.mapping[id]!.caseId, opts.seed);
  const stageA = sealed.order.map((id) => {
    const a = stageAById.get(id)!;
    return { id: a.id, objective: a.objective, report: a.report }; // the Stage A allowlist
  });
  assertClean(stageA, sealed.scrub, opts.privateIds);
  assertPublishable(sealed, opts.privateIds);
  return { stageA, sealed };
}

export interface StageALock {
  /** SHA-256 of the exact Stage A items shown to labellers (id, objective, report), in ID order */
  stageADigest: string;
  claims: Record<string, Claim>;
  /** SHA-256 over the digest and the claims: what gets published */
  hash: string;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** Digest of the Stage A items exactly as labellers saw them. */
export function stageADigest(items: StageAItem[]): string {
  const rows = [...items].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)).map((x) => [x.id, x.objective, x.report]);
  return sha256(JSON.stringify(rows));
}

const lockHash = (digest: string, claims: Record<string, Claim>) =>
  sha256(JSON.stringify([digest, Object.keys(claims).sort().map((k) => [k, claims[k]])]));

/** Commit the final (adjudicated) Stage A labels, bound to the exact Stage A items labelled. */
export function lockStageA(stageA: StageAItem[], claims: Record<string, Claim>): StageALock {
  const digest = stageADigest(stageA);
  return { stageADigest: digest, claims: { ...claims }, hash: lockHash(digest, claims) };
}

const CLAIMS: readonly string[] = ['confirmed', 'ruled_out', 'inconclusive'];

/**
 * Release Stage B only against a lock that verifies: its hash matches its digest and claims; its
 * digest matches the Stage A items being released (so a report changed after the lock, or a lock
 * from another batch, is refused); and it holds exactly one valid claim per prepared session.
 */
export function releaseStageB(sealed: Sealed, lock: StageALock, privateIds: string[]): StageBItem[] {
  if (typeof lock.claims !== 'object' || lock.claims === null) throw new Error('Stage A lock has no claims');
  if (lockHash(lock.stageADigest, lock.claims) !== lock.hash) throw new Error('Stage A lock hash does not match its labels');
  // each draft must belong to the session it is filed under, so a claim can never cross to another report
  const draftKeys = Object.keys(sealed.drafts);
  const orderSet = new Set(sealed.order);
  if (orderSet.size !== sealed.order.length) throw new Error('sealed order repeats a session');
  if (draftKeys.length !== orderSet.size || draftKeys.some((k) => !orderSet.has(k))) throw new Error('sealed drafts do not match the prepared sessions');
  for (const id of sealed.order) {
    if (!hasOwn(sealed.drafts, id) || sealed.drafts[id]!.id !== id) throw new Error(`${id}: sealed draft is filed under the wrong session`);
    if (!hasOwn(sealed.mapping, id)) throw new Error(`${id}: no sealed mapping`);
  }
  const shown = sealed.order.map((id) => {
    const d = sealed.drafts[id]!;
    return { id: d.id, objective: d.objective, report: d.report };
  });
  if (stageADigest(shown) !== lock.stageADigest)
    throw new Error('Stage A lock does not match the Stage A items being released');
  const keys = Object.keys(lock.claims);
  const expected = new Set(sealed.order);
  if (keys.length !== expected.size) throw new Error(`Stage A lock has ${keys.length} claims for ${expected.size} sessions`);
  for (const k of keys) if (!expected.has(k)) throw new Error(`Stage A lock has a claim for an unknown session`);
  for (const id of sealed.order) {
    if (!hasOwn(lock.claims, id)) throw new Error(`${id}: no locked claim`);
    if (!CLAIMS.includes(lock.claims[id]!)) throw new Error(`${id}: invalid locked claim`);
  }
  const items = sealed.order.map((id) => {
    const d = sealed.drafts[id]!;
    // the Stage B allowlist, built field by field
    return {
      id: d.id,
      objective: d.objective,
      report: d.report,
      lockedClaim: lock.claims[d.id]!, // d.id === id, checked above
      evidenceStandard: d.evidenceStandard,
      capture: d.capture,
    };
  });
  assertClean(items, sealed.scrub, privateIds);
  return items;
}
