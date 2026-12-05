import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type { Playbook, Step } from './types.ts';

const X_GAP = 280;
const Y_GAP = 120;

type EdgeKind = 'success' | 'failure' | 'completion';

const EDGE_COLOR: Record<EdgeKind, string> = {
  success: '#16a34a',
  failure: '#ef4444',
  completion: '#6b7280',
};

const IMPACT_COLOR: Record<Step['impact'], string> = {
  read_only: '#3b82f6',
  state_changing: '#f59e0b',
  noisy: '#f97316',
  destructive: '#ef4444',
};

function outgoing(s: Step): string[] {
  return [
    ...(s.pivots?.on_success ?? []),
    ...(s.pivots?.on_failure ?? []),
    ...(s.pivots?.on_completion ?? []),
  ];
}

/** Longest-path depth from the start step; orphans land in column 0. */
function computeDepths(pb: Playbook): Map<string, number> {
  const byId = new Map(pb.steps.map((s) => [s.id, s]));
  const start = pb.workflow_start ?? pb.steps[0]?.id;
  const depth = new Map<string, number>();

  const visit = (id: string, d: number, stack: Set<string>): void => {
    const cur = depth.get(id);
    if (cur === undefined || d > cur) depth.set(id, d);
    if (stack.has(id)) return; // cycle guard
    const s = byId.get(id);
    if (!s) return;
    const next = new Set(stack).add(id);
    for (const t of outgoing(s)) visit(t, d + 1, next);
  };

  if (start) visit(start, 0, new Set());
  for (const s of pb.steps) if (!depth.has(s.id)) depth.set(s.id, 0);
  return depth;
}

export function toGraph(pb: Playbook): { nodes: Node[]; edges: Edge[] } {
  const depth = computeDepths(pb);

  const byDepth = new Map<number, string[]>();
  for (const s of pb.steps) {
    const d = depth.get(s.id) ?? 0;
    const col = byDepth.get(d) ?? [];
    col.push(s.id);
    byDepth.set(d, col);
  }

  const nodes: Node[] = pb.steps.map((s) => {
    const d = depth.get(s.id) ?? 0;
    const col = byDepth.get(d) ?? [];
    const row = Math.max(0, col.indexOf(s.id));
    return {
      id: s.id,
      position: { x: d * X_GAP, y: row * Y_GAP },
      data: { label: s.id, step: s },
      style: {
        background: '#111722',
        color: '#e6edf3',
        border: `1px solid #263040`,
        borderLeft: `4px solid ${IMPACT_COLOR[s.impact]}`,
        borderRadius: 8,
        padding: '8px 12px',
        fontSize: 12,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        width: 180,
      },
    } satisfies Node;
  });

  const edges: Edge[] = [];
  const push = (source: string, targets: string[] | undefined, kind: EdgeKind): void => {
    for (const target of targets ?? []) {
      edges.push({
        id: `${source}-${kind}-${target}`,
        source,
        target,
        animated: kind === 'success',
        style: { stroke: EDGE_COLOR[kind], strokeWidth: 2 },
        markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR[kind] },
        label: kind === 'completion' ? undefined : kind,
        labelStyle: { fill: EDGE_COLOR[kind], fontSize: 10 },
        labelBgStyle: { fill: '#0a0e14' },
      });
    }
  };

  for (const s of pb.steps) {
    push(s.id, s.pivots?.on_success, 'success');
    push(s.id, s.pivots?.on_failure, 'failure');
    push(s.id, s.pivots?.on_completion, 'completion');
  }

  // cross-playbook handoffs -> distinct "portal" nodes (click switches playbook)
  const maxDepth = Math.max(0, ...pb.steps.map((s) => depth.get(s.id) ?? 0));
  const portalRow = new Map<string, number>();
  for (const s of pb.steps) {
    for (const h of s.pivots?.handoffs ?? []) {
      const pid = `portal:${h.target_playbook}`;
      if (!portalRow.has(pid)) {
        portalRow.set(pid, portalRow.size);
        nodes.push({
          id: pid,
          position: { x: (maxDepth + 1) * X_GAP, y: (portalRow.get(pid) ?? 0) * Y_GAP },
          data: { label: `↗ ${h.target_playbook}`, portalTo: h.target_playbook },
          style: {
            background: '#1a1030',
            color: '#d8b4fe',
            border: '1px dashed #7c3aed',
            borderRadius: 8,
            padding: '8px 12px',
            fontSize: 12,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            width: 180,
            cursor: 'pointer',
          },
        } satisfies Node);
      }
      edges.push({
        id: `${s.id}-handoff-${h.on}-${pid}`,
        source: s.id,
        target: pid,
        animated: false,
        style: { stroke: EDGE_COLOR[h.on], strokeWidth: 2, strokeDasharray: '6 4' },
        markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR[h.on] },
        label: `↗ ${h.on}`,
        labelStyle: { fill: EDGE_COLOR[h.on], fontSize: 10 },
        labelBgStyle: { fill: '#0a0e14' },
      });
    }
  }

  return { nodes, edges };
}

export { IMPACT_COLOR };
