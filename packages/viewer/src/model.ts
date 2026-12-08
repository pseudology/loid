// Pure derivations over kb-bundle.json. Nothing here invents data: every value is either read
// from the bundle or computed from it (ordering, grouping, cross-references).
import type { Handoff, KbBundle, Playbook, Step } from './types.ts';

/* ───────────────────────── classification ───────────────────────── */

export const isTextbook = (pb: Playbook): boolean => pb.tags?.includes('textbook') === true;
export const isLabVerified = (pb: Playbook): boolean => pb.verified_against.provenance === 'lab_verified';

/* ───────────────────────── signal pillars ─────────────────────────
 * A pillar is a viewer-side grouping of signal namespaces (the bundle carries signals, not pillars).
 * A playbook lands in the first pillar any of its required signals falls under. Pillars are grouped
 * into two layers so the map reads "where the request is handled" vs "who is allowed to do what". */

export type LayerId = 'transport' | 'identity';

export interface Layer {
  id: LayerId;
  label: string;
  namespaces: string;
}

export const LAYERS: Layer[] = [
  { id: 'transport', label: 'Transport & request handling', namespaces: 'web.*' },
  { id: 'identity', label: 'APIs, identity & authorization', namespaces: 'api.* · auth.* · access_control.*' },
];

export interface Pillar {
  id: string;
  label: string;
  layer: LayerId;
  /** signal namespaces (or exact leaves) that place a playbook here */
  prefixes: string[];
}

export const PILLARS: Pillar[] = [
  { id: 'proxy', label: 'Proxy or gateway in front', layer: 'transport', prefixes: ['web.proxy'] },
  { id: 'cache', label: 'HTTP cache in front', layer: 'transport', prefixes: ['web.cache'] },
  { id: 'stack', label: 'Fingerprinted server stack', layer: 'transport', prefixes: ['web.response.fingerprint'] },
  {
    id: 'fetch',
    label: 'Server-side fetch of user URLs',
    layer: 'transport',
    prefixes: ['web.request', 'web.input.accepts_url'],
  },
  { id: 'body', label: 'Request body parsing', layer: 'transport', prefixes: ['web.input'] },
  { id: 'graphql', label: 'GraphQL API', layer: 'identity', prefixes: ['api.graphql'] },
  { id: 'jwt', label: 'JWT authentication', layer: 'identity', prefixes: ['auth.jwt'] },
  { id: 'oauth', label: 'OAuth / OIDC login', layer: 'identity', prefixes: ['auth.oauth'] },
  {
    id: 'authz',
    label: 'Access-control decisions',
    layer: 'identity',
    prefixes: ['access_control', 'api.object_reference', 'auth.session'],
  },
];
const OTHER: Pillar = { id: 'other', label: 'Other surfaces', layer: 'identity', prefixes: [] };

const underPrefix = (sig: string, px: string): boolean => sig === px || sig.startsWith(`${px}.`);

export function pillarOf(pb: Playbook): Pillar {
  const sigs = pb.surface?.required_signals ?? [];
  return PILLARS.find((p) => p.prefixes.some((px) => sigs.some((s) => underPrefix(s, px)))) ?? OTHER;
}

/** The display form of a pillar's namespace(s), e.g. `web.proxy.*`. */
export const pillarNamespace = (p: Pillar): string => p.prefixes.map((x) => `${x}.*`).join('  ');

export interface PillarGroup {
  pillar: Pillar;
  /** all playbooks in the pillar, core first */
  all: Playbook[];
  shown: Playbook[];
  hidden: Playbook[];
}

export function groupByPillar(playbooks: Playbook[], showTextbook: boolean): PillarGroup[] {
  return [...PILLARS, OTHER]
    .map((pillar) => {
      const all = playbooks
        .filter((pb) => pillarOf(pb).id === pillar.id)
        .sort((a, b) => Number(isTextbook(a)) - Number(isTextbook(b)));
      const shown = all.filter((pb) => showTextbook || !isTextbook(pb));
      return { pillar, all, shown, hidden: all.filter((pb) => !shown.includes(pb)) };
    })
    .filter((g) => g.all.length > 0);
}

/* ───────────────────────── handoffs (cross-playbook) ───────────────────────── */

export interface HandoffRef {
  from: string;
  fromStep: string;
  to: string;
  handoff: Handoff;
}

export function allHandoffs(bundle: KbBundle): HandoffRef[] {
  const out: HandoffRef[] = [];
  for (const pb of bundle.playbooks)
    for (const s of pb.steps)
      for (const h of s.pivots?.handoffs ?? [])
        out.push({ from: pb.id, fromStep: s.id, to: h.target_playbook, handoff: h });
  return out;
}

/* ───────────────────────── step listing ─────────────────────────
 * Steps are laid out as a linear listing, like a disassembler's linear view: the main path reads
 * top to bottom (success / completion edges preferred), terminal steps sink to the end, and every
 * pivot is drawn as a jump arc in the left gutter. */

export type BranchKind = 'success' | 'failure' | 'completion';
export type Outcome = 'positive' | 'negative' | 'neutral';

export interface Branch {
  kind: BranchKind;
  from: string;
  to: string;
}

export interface ListedStep {
  step: Step;
  /** 1-based position in the listing */
  n: number;
  isStart: boolean;
  isTerminal: boolean;
  /** terminal outcome, read from the step id (done-positive / done-negative ...) */
  outcome: Outcome | null;
  branches: Branch[];
  /** steps that jump here */
  incoming: Branch[];
}

export function outgoing(s: Step): Branch[] {
  const p = s.pivots ?? {};
  return [
    ...(p.on_success ?? []).map((to) => ({ kind: 'success' as const, from: s.id, to })),
    ...(p.on_completion ?? []).map((to) => ({ kind: 'completion' as const, from: s.id, to })),
    ...(p.on_failure ?? []).map((to) => ({ kind: 'failure' as const, from: s.id, to })),
  ];
}

export function terminalOutcome(step: Step): Outcome {
  const id = step.id.toLowerCase();
  if (/positive|confirmed(?!-no)/.test(id)) return 'positive';
  if (/negative|no-key|-off$/.test(id)) return 'negative';
  return 'neutral';
}

export function listSteps(pb: Playbook): ListedStep[] {
  const byId = new Map(pb.steps.map((s) => [s.id, s]));
  const startId = pb.workflow_start ?? pb.steps[0]?.id;
  const isTerminal = (s: Step) => outgoing(s).length === 0 && (s.pivots?.handoffs?.length ?? 0) === 0;

  // DFS from the start, following success/completion before failure, skipping terminals.
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    const s = byId.get(id);
    if (!s || seen.has(id) || isTerminal(s)) return;
    seen.add(id);
    order.push(id);
    for (const b of outgoing(s)) visit(b.to);
  };
  if (startId) visit(startId);
  for (const s of pb.steps) visit(s.id);

  const rank: Record<Outcome, number> = { positive: 0, neutral: 1, negative: 2 };
  const terminals = pb.steps
    .filter((s) => isTerminal(s))
    .sort((a, b) => rank[terminalOutcome(a)] - rank[terminalOutcome(b)]);
  for (const t of terminals) order.push(t.id);

  const incoming = new Map<string, Branch[]>();
  for (const s of pb.steps)
    for (const b of outgoing(s)) incoming.set(b.to, [...(incoming.get(b.to) ?? []), b]);

  return order.map((id, i) => {
    const step = byId.get(id)!;
    const term = isTerminal(step);
    return {
      step,
      n: i + 1,
      isStart: id === startId,
      isTerminal: term,
      outcome: term ? terminalOutcome(step) : null,
      branches: outgoing(step),
      incoming: incoming.get(id) ?? [],
    };
  });
}

/* ───────────────────────── dataflow ───────────────────────── */

export interface VarFlow {
  name: string;
  /** step ids that capture (define) the variable */
  setBy: string[];
  /** step ids that consume it */
  usedBy: string[];
}

export function dataflow(pb: Playbook): Map<string, VarFlow> {
  const m = new Map<string, VarFlow>();
  const get = (name: string) => {
    let v = m.get(name);
    if (!v) m.set(name, (v = { name, setBy: [], usedBy: [] }));
    return v;
  };
  for (const v of pb.variables ?? []) get(v.name);
  for (const s of pb.steps) {
    for (const c of s.captures ?? []) get(c.name).setBy.push(s.id);
    for (const c of s.consumes ?? []) get(c).usedBy.push(s.id);
  }
  return m;
}

export const pad2 = (n: number): string => String(n).padStart(2, '0');

/* ───────────────────────── search ───────────────────────── */

export function matches(pb: Playbook, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return (
    pb.id.toLowerCase().includes(s) ||
    pb.title.toLowerCase().includes(s) ||
    (pb.tags ?? []).some((t) => t.toLowerCase().includes(s)) ||
    (pb.surface?.required_signals ?? []).some((x) => x.toLowerCase().includes(s)) ||
    pb.summary.toLowerCase().includes(s)
  );
}

/* ───────────────────────── map helpers ───────────────────────── */

export const IMPACT_ORDER = ['read_only', 'state_changing', 'noisy', 'destructive'] as const;

/** Short names for tight places (graph spokes, overview cells); the full label stays the title. */
export const PILLAR_SHORT: Record<string, string> = {
  proxy: 'Proxy / gateway',
  cache: 'HTTP cache',
  stack: 'Server stack',
  fetch: 'Server-side fetch',
  body: 'Body parsing',
  graphql: 'GraphQL',
  jwt: 'JWT',
  oauth: 'OAuth / OIDC',
  authz: 'Access control',
  other: 'Other',
};

/** Steps per impact, counted over the non-terminal steps of the given playbooks. */
export function impactMix(pbs: Playbook[]): Record<(typeof IMPACT_ORDER)[number], number> {
  const m = { read_only: 0, state_changing: 0, noisy: 0, destructive: 0 };
  for (const pb of pbs) for (const l of listSteps(pb)) if (!l.isTerminal) m[l.step.impact]++;
  return m;
}

export const provenanceRank = (pb: Playbook): number => (isTextbook(pb) ? 2 : isLabVerified(pb) ? 0 : 1);
