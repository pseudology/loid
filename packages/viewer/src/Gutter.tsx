// Disassembler-style jump arcs. Arcs are drawn in a gutter beside a column of DOM elements: each
// arc leaves a source anchor, runs along a vertical lane, and enters a destination anchor with an
// arrowhead. Anchors are plain elements tagged with `data-anchor="<key>"`; positions are measured
// after layout, so the arcs stay correct however the content wraps.
import { useLayoutEffect, useRef, useState } from 'react';

export interface Arc {
  id: string;
  src: string;
  dst: string;
  /** css modifier: success | failure | completion | handoff-success ... */
  kind: string;
  /** arcs that share `bus` and `dst` are allowed to share a lane (a bus with several taps) */
  bus?: string;
  /** ids this arc relates to, for focus highlighting */
  touches: string[];
}

interface Placed extends Arc {
  y1: number;
  y2: number;
  lane: number;
}

const LANE = 12;
const INSET = 14;

function measure(container: HTMLElement, arcs: Arc[]): Placed[] {
  const top = container.getBoundingClientRect().top;
  const pos = new Map<string, { y: number; h: number }>();
  for (const el of container.querySelectorAll<HTMLElement>('[data-anchor]')) {
    const r = el.getBoundingClientRect();
    if (r.height === 0) continue;
    pos.set(el.dataset.anchor!, { y: r.top - top + r.height / 2, h: r.height });
  }

  // spread arcs that share an anchor end so arrowheads/taps never coincide
  const users = new Map<string, string[]>();
  const use = (k: string, arcKey: string) => {
    const l = users.get(k) ?? [];
    if (!l.includes(arcKey)) l.push(arcKey);
    users.set(k, l);
  };
  for (const a of arcs) {
    use(`s:${a.src}`, a.id);
    use(`d:${a.dst}`, `${a.bus ?? a.id}`);
  }
  const offset = (k: string, arcKey: string, h: number) => {
    const l = users.get(k) ?? [arcKey];
    const i = l.indexOf(arcKey);
    const step = Math.min(7, (h - 6) / Math.max(1, l.length));
    return (i - (l.length - 1) / 2) * step;
  };

  const placed: Placed[] = [];
  for (const a of arcs) {
    const s = pos.get(a.src);
    const d = pos.get(a.dst);
    if (!s || !d) continue;
    placed.push({
      ...a,
      y1: s.y + offset(`s:${a.src}`, a.id, s.h),
      y2: d.y + offset(`d:${a.dst}`, a.bus ?? a.id, d.h),
      lane: 0,
    });
  }

  // lane assignment: shortest spans take the innermost lanes; a bus shares one lane
  const groups = new Map<string, Placed[]>();
  for (const p of placed) {
    const g = `${p.bus ?? p.id}→${p.dst}`;
    groups.set(g, [...(groups.get(g) ?? []), p]);
  }
  const spans = [...groups.values()].map((ps) => {
    const ys = ps.flatMap((p) => [p.y1, p.y2]);
    return { ps, lo: Math.min(...ys), hi: Math.max(...ys) };
  });
  spans.sort((a, b) => a.hi - a.lo - (b.hi - b.lo));
  const lanes: Array<Array<[number, number]>> = [];
  for (const sp of spans) {
    let lane = 0;
    while (lanes[lane]?.some(([lo, hi]) => sp.lo < hi + 6 && sp.hi > lo - 6)) lane++;
    (lanes[lane] ??= []).push([sp.lo, sp.hi]);
    for (const p of sp.ps) p.lane = lane;
  }
  return placed;
}

export const compactLaneWidth = (lanes: number): number => 10 + Math.max(1, lanes) * 10 + 8;

export function laneWidth(lanes: number): number {
  return INSET + Math.max(1, lanes) * LANE + 6;
}

export function Gutter({
  arcs,
  side,
  focus,
  deps,
  onLanes,
  compact,
}: {
  arcs: Arc[];
  /** tighter lanes for small inline paths */
  compact?: boolean;
  side: 'left' | 'right';
  focus: string | null;
  /** anything that changes layout */
  deps: unknown[];
  onLanes?: (lanes: number) => void;
}) {
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [height, setHeight] = useState(0);
  const svgRef = useRef<SVGSVGElement>(null);

  // The container is the svg's parent. (An ancestor's ref is not attached yet when a child's
  // layout effect runs, so a ref passed down from the container would still be null here.)
  useLayoutEffect(() => {
    const el = svgRef.current?.parentElement;
    if (!el) return;
    let alive = true;
    const run = () => {
      if (!alive) return;
      const p = measure(el, arcs);
      setPlaced(p);
      setHeight(el.scrollHeight);
      onLanes?.(p.reduce((m, x) => Math.max(m, x.lane + 1), 0));
    };
    run();
    // ResizeObserver callbacks are already batched per frame; re-measure once web fonts settle too
    const ro = new ResizeObserver(run);
    ro.observe(el);
    void document.fonts?.ready.then(run);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [arcs, ...deps]);

  const lanes = placed.reduce((m, x) => Math.max(m, x.lane + 1), 0);
  const width = compact ? compactLaneWidth(lanes) : laneWidth(lanes);
  // edge = where arcs meet the content column; lanes grow away from it
  const edge = side === 'left' ? width : 0;
  const dir = side === 'left' ? -1 : 1;

  // draw focused arcs last so they sit on top
  const ordered = [...placed].sort(
    (a, b) => Number(focus !== null && a.touches.includes(focus)) - Number(focus !== null && b.touches.includes(focus)),
  );

  const buses = new Map<string, Placed[]>();
  for (const p of placed) {
    const k = `${p.bus ?? p.id}→${p.dst}`;
    buses.set(k, [...(buses.get(k) ?? []), p]);
  }

  return (
    <svg
      ref={svgRef}
      className={`gutter gutter-${side}${focus ? ' has-focus' : ''}`}
      width={width}
      height={height}
      style={{ [side]: `-${width}px` }}
      aria-hidden="true"
    >
      {ordered.map((p) => {
        const x = edge + dir * ((compact ? 10 : INSET) + p.lane * (compact ? 10 : LANE));
        const tip = edge - dir * 1;
        let d: string;
        const bus = compact ? (buses.get(`${p.bus ?? p.id}→${p.dst}`) ?? []) : [];
        if (bus.length > 1) {
          // several pivots into one step, drawn small: one spine down the lane, each source a short
          // tap into it, so the fan reads as a single bus rather than a hatch of near-parallel curves
          const down = p.y2 > p.y1 ? 1 : -1;
          const far = bus.reduce((m, b) => (Math.abs(b.y1 - p.y2) > Math.abs(m.y1 - p.y2) ? b : m), bus[0]!);
          const r = 6;
          const tap = `M ${edge} ${p.y1} C ${x} ${p.y1} ${x} ${p.y1} ${x} ${p.y1 + down * r}`;
          d =
            far === p
              ? `${tap} V ${p.y2 - down * r} C ${x} ${p.y2} ${x} ${p.y2} ${tip + dir * 6} ${p.y2}`
              : tap;
        } else {
          // one continuous cubic: both handles sit beyond the lane so the curve's widest point lands
          // on it (a cubic with equal handles reaches 3/4 of the way), leaving and entering flat
          const cx2 = edge + (x - edge) / 0.75;
          d = `M ${edge} ${p.y1} C ${cx2} ${p.y1} ${cx2} ${p.y2} ${tip + dir * 6} ${p.y2}`;
        }
        const on = focus !== null && p.touches.includes(focus);
        return (
          <g key={p.id} className={`arc arc-${p.kind}${on ? ' is-on' : ''}`}>
            <path d={d} />
            <circle cx={edge + dir * 2.5} cy={p.y1} r={2.2} />
            <polygon points={`${tip},${p.y2} ${tip + dir * 7},${p.y2 - 3.5} ${tip + dir * 7},${p.y2 + 3.5}`} />
          </g>
        );
      })}
    </svg>
  );
}
