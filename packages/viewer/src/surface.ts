// Level-1 Surface Map: target -> signal pillars -> playbooks, generated from kb-bundle.json.
// A playbook sits under the FIRST pillar (in the order below) that one of its
// surface.required_signals falls in: roughly "what the agent observes first" on a target.
import { MarkerType, Position, type Edge, type Node } from '@xyflow/react';
import type { KbBundle, Playbook } from './types.ts';

export interface Pillar {
  id: string;
  label: string;
  /** signal namespaces (or exact leaves) that place a playbook here */
  prefixes: string[];
}

export const PILLARS: Pillar[] = [
  { id: 'proxy', label: 'Proxy or gateway in front', prefixes: ['web.proxy'] },
  { id: 'cache', label: 'HTTP cache in front', prefixes: ['web.cache'] },
  { id: 'stack', label: 'Fingerprinted server stack', prefixes: ['web.response.fingerprint'] },
  { id: 'graphql', label: 'GraphQL API', prefixes: ['api.graphql'] },
  { id: 'jwt', label: 'JWT authentication', prefixes: ['auth.jwt'] },
  { id: 'oauth', label: 'OAuth / OIDC login', prefixes: ['auth.oauth'] },
  { id: 'fetch', label: 'Server-side fetch of user URLs', prefixes: ['web.request', 'web.input.accepts_url'] },
  { id: 'body', label: 'Request body parsing', prefixes: ['web.input'] },
  { id: 'authz', label: 'Access-control decisions', prefixes: ['access_control', 'api.object_reference', 'auth.session'] },
];
const OTHER: Pillar = { id: 'other', label: 'Other surfaces', prefixes: [] };

export const isTextbook = (pb: Playbook): boolean => pb.tags?.includes('textbook') === true;

export function pillarOf(pb: Playbook): Pillar {
  const sigs = pb.surface?.required_signals ?? [];
  const hit = (px: string) => sigs.some((s) => s === px || s.startsWith(`${px}.`));
  return PILLARS.find((p) => p.prefixes.some(hit)) ?? OTHER;
}

export interface PillarGroup {
  pillar: Pillar;
  shown: Playbook[];
  hiddenTextbook: number;
}

export function groupByPillar(bundle: KbBundle, showTextbook: boolean): PillarGroup[] {
  return [...PILLARS, OTHER]
    .map((pillar) => {
      const all = bundle.playbooks.filter((pb) => pillarOf(pb).id === pillar.id);
      const shown = all.filter((pb) => showTextbook || !isTextbook(pb));
      return { pillar, shown, hiddenTextbook: all.length - shown.length };
    })
    .filter((g) => g.shown.length + g.hiddenTextbook > 0);
}

const X = { root: 0, pillar: 300, playbook: 640 };
const ROW = 58;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
const LINE = '#3a4658';
const HANDOFF = '#7c3aed';

const base = {
  sourcePosition: Position.Right,
  targetPosition: Position.Left,
} as const;

export function toSurfaceGraph(bundle: KbBundle, showTextbook: boolean): { nodes: Node[]; edges: Edge[] } {
  const groups = groupByPillar(bundle, showTextbook);
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const visible = new Set<string>();
  let row = 0;
  const pillarYs: number[] = [];

  for (const g of groups) {
    const first = row;
    for (const pb of g.shown) {
      visible.add(pb.id);
      const textbook = isTextbook(pb);
      const verified = pb.verified_against.provenance === 'lab_verified';
      nodes.push({
        id: `pb:${pb.id}`,
        ...base,
        position: { x: X.playbook, y: row * ROW },
        data: { label: pb.id, playbookId: pb.id },
        style: {
          background: textbook ? '#0d1119' : '#111722',
          color: textbook ? '#8b98a9' : '#e6edf3',
          border: `1px ${textbook ? 'dashed' : 'solid'} #263040`,
          borderLeft: `4px solid ${verified ? '#16a34a' : '#f59e0b'}`,
          borderRadius: 8,
          padding: '7px 10px',
          fontSize: 11,
          fontFamily: MONO,
          width: 300,
          cursor: 'pointer',
        },
      });
      edges.push({
        id: `e:${g.pillar.id}:${pb.id}`,
        source: `pillar:${g.pillar.id}`,
        target: `pb:${pb.id}`,
        type: 'smoothstep',
        style: { stroke: LINE, strokeWidth: 1.5 },
      });
      row += 1;
    }
    if (g.shown.length === 0) row += 1; // a pillar whose playbooks are all hidden still gets a row
    const y = ((first + Math.max(first, row - 1)) / 2) * ROW;
    pillarYs.push(y);
    const n = g.shown.length;
    const label =
      `${g.pillar.label} · ${n}` + (g.hiddenTextbook ? ` (+${g.hiddenTextbook} textbook hidden)` : '');
    nodes.push({
      id: `pillar:${g.pillar.id}`,
      ...base,
      position: { x: X.pillar, y },
      data: { label, pillarId: g.pillar.id },
      style: {
        background: '#0f1a14',
        color: n ? '#86efac' : '#5b6b60',
        border: `1px ${n ? 'solid' : 'dashed'} #16a34a55`,
        borderRadius: 8,
        padding: '8px 12px',
        fontSize: 12,
        width: 280,
      },
    });
    edges.push({
      id: `e:root:${g.pillar.id}`,
      source: 'root',
      target: `pillar:${g.pillar.id}`,
      type: 'smoothstep',
      style: { stroke: LINE, strokeWidth: 1.5 },
    });
    row += 0.4; // a little air between pillars
  }

  const rootY = pillarYs.length ? (Math.min(...pillarYs) + Math.max(...pillarYs)) / 2 : 0;
  nodes.push({
    id: 'root',
    ...base,
    position: { x: X.root, y: rootY },
    data: { label: 'Web / API target' },
    style: {
      background: '#16202e',
      color: '#e6edf3',
      border: '1px solid #3b82f6',
      borderRadius: 10,
      padding: '12px 14px',
      fontSize: 13,
      fontWeight: 600,
      width: 200,
    },
  });

  // pivots.handoffs between playbooks: dashed, only when both ends are shown
  const seen = new Set<string>();
  for (const pb of bundle.playbooks) {
    if (!visible.has(pb.id)) continue;
    for (const s of pb.steps) {
      for (const h of s.pivots?.handoffs ?? []) {
        const id = `h:${pb.id}:${h.target_playbook}`;
        if (!visible.has(h.target_playbook) || seen.has(id)) continue;
        seen.add(id);
        edges.push({
          id,
          source: `pb:${pb.id}`,
          target: `pb:${h.target_playbook}`,
          type: 'smoothstep',
          style: { stroke: HANDOFF, strokeWidth: 1.5, strokeDasharray: '6 4' },
          markerEnd: { type: MarkerType.ArrowClosed, color: HANDOFF },
        });
      }
    }
  }

  return { nodes, edges };
}
