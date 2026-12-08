// Radial coverage chart: the target at the centre, signal pillars on an inner ring, every shown
// playbook on the outer ring, handoffs as curves through the middle. Positions are derived from
// the bundle's grouping alone; names label the ring only for the pillar in focus, so the chart
// stays legible however many playbooks the knowledge base grows to.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PILLAR_SHORT, isLabVerified, isTextbook, matches, pillarNamespace } from './model.ts';
import { playbookHref } from './parts.tsx';
import { HiddenNote, Preview, type MapCtx } from './SurfaceMap.tsx';
import type { Playbook } from './types.ts';

interface Node {
  pb: Playbook;
  pillar: string;
  a: number;
}

const TAU = Math.PI * 2;
const worst = (pb: Playbook) =>
  pb.steps.some((s) => s.impact === 'destructive')
    ? 'destructive'
    : pb.steps.some((s) => s.impact === 'noisy')
      ? 'noisy'
      : 'quiet';

export function GraphView({ ctx }: { ctx: MapCtx }) {
  const { groups, shownHandoffs, handoffs, focus, setFocus, pillar, onPillar, query } = ctx;
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 640 });
  const [hoverPillar, setHoverPillar] = useState<string | null>(null);
  const [inside, setInside] = useState(false);
  const [rot, setRot] = useState(0);
  const rotRef = useRef(0);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect;
      setSize({ w: Math.max(320, r.width), h: Math.max(320, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { nodes, pillarAngle } = useMemo(() => {
    const slots = groups.reduce((n, g) => n + Math.max(1, g.shown.length), 0) + groups.length;
    const nodes: Node[] = [];
    const pillarAngle = new Map<string, number>();
    let k = 0;
    for (const g of groups) {
      const start = k;
      for (const pb of g.shown) nodes.push({ pb, pillar: g.pillar.id, a: -Math.PI / 2 + (TAU * k++) / slots });
      if (g.shown.length === 0) k++;
      pillarAngle.set(g.pillar.id, -Math.PI / 2 + (TAU * (start + (k - 1 - start) / 2)) / slots);
      k++; // gap between pillars
    }
    return { nodes, pillarAngle };
  }, [groups]);

  const byId = new Map(nodes.map((n) => [n.pb.id, n]));
  // the wheel turns its pillar in focus to three o'clock, so that pillar's names run out
  // horizontally into the open space right of the ring; the centre sits left to leave that room
  // a small knowledge base names every leaf, which needs room above and below the ring too
  const labelAll = nodes.length <= 40;
  const R2 = Math.max(
    110,
    Math.min(size.w / 2 - (labelAll ? 190 : 150), (size.h - 44) / 2 - (labelAll ? 166 : 30), 400),
  );
  const R1 = R2 * 0.58;
  const cx = labelAll ? size.w / 2 : Math.max(R2 + 70, size.w / 2 - 110);
  const cy = (size.h - 44) / 2; // the legend owns the bottom 44px
  const at = (a: number, r: number) => [cx + r * Math.cos(a + rot), cy + r * Math.sin(a + rot)] as const;
  const f = (n: number) => n.toFixed(1);

  // the preview always holds a playbook: the focused one, else the first in the selected pillar
  const inScope = (id: string) => byId.has(id) && (!pillar || byId.get(id)!.pillar === pillar);
  const shown = focus && inScope(focus.id) ? focus : (nodes.find((n) => !pillar || n.pillar === pillar)?.pb ?? null);
  const focusPillar = shown ? byId.get(shown.id)?.pillar : undefined;
  const lit: string | null = hoverPillar || pillar || focusPillar || null;
  const anchor = pillar || focusPillar || null;
  // freeze while the pointer is over the chart, so nothing moves out from under it
  const [held, setHeld] = useState<string | null>(anchor);
  useEffect(() => {
    if (!inside) setHeld(anchor);
  }, [anchor, inside]);
  const labelPillar = held;

  useEffect(() => {
    const a = held ? pillarAngle.get(held) : undefined;
    if (a === undefined) return;
    const from = rotRef.current;
    let to = -a;
    while (to - from > Math.PI) to -= TAU;
    while (to - from < -Math.PI) to += TAU;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(to - from) < 1e-3) {
      rotRef.current = to;
      setRot(to);
      return;
    }
    const t0 = performance.now();
    const dur = 720;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(2, -10 * k); // exponential ease-out
      rotRef.current = from + (to - from) * (k === 1 ? 1 : e);
      setRot(rotRef.current);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [held, pillarAngle]);
  const q = query;
  const sideGroup = groups.find((g) => g.pillar.id === (pillar ?? lit)) ?? null;
  const touches = (id: string) =>
    shown !== null &&
    shownHandoffs.some((h) => (h.from === shown.id && h.to === id) || (h.to === shown.id && h.from === id));

  // Pillar names: try four spots around each node and keep the one that crosses the least, scoring
  // the spoke (inward), the fan (outward), the other pillar nodes, and the names already placed.
  const pillarLabels = new Map<string, { x: number; y: number; anchor: 'start' | 'end' | 'middle' }>();
  {
    type Box = { x0: number; x1: number; y0: number; y1: number };
    const placed: Box[] = [];
    const nodesXY = groups.map((g) => at(pillarAngle.get(g.pillar.id)!, R1));
    const hit = (b: Box, x: number, y: number, r: number) =>
      x + r > b.x0 && x - r < b.x1 && y + r > b.y0 && y - r < b.y1;
    groups.forEach((g, gi) => {
      const a = pillarAngle.get(g.pillar.id)! + rot;
      const [px, py] = nodesXY[gi]!;
      const w = (PILLAR_SHORT[g.pillar.id] ?? g.pillar.label).length * 6.4;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      const cands = [
        {
          dx: 1,
          dy: 0,
          x: px + 20,
          y: py,
          anchor: 'start' as const,
          box: { x0: px + 20, x1: px + 20 + w, y0: py - 9, y1: py + 9 },
        },
        {
          dx: -1,
          dy: 0,
          x: px - 20,
          y: py,
          anchor: 'end' as const,
          box: { x0: px - 20 - w, x1: px - 20, y0: py - 9, y1: py + 9 },
        },
        {
          dx: 0,
          dy: -1,
          x: px,
          y: py - 24,
          anchor: 'middle' as const,
          box: { x0: px - w / 2, x1: px + w / 2, y0: py - 33, y1: py - 15 },
        },
        {
          dx: 0,
          dy: 1,
          x: px,
          y: py + 25,
          anchor: 'middle' as const,
          box: { x0: px - w / 2, x1: px + w / 2, y0: py + 16, y1: py + 34 },
        },
      ];
      let best = cands[0]!;
      let bestScore = Infinity;
      for (const c of cands) {
        const radial = c.dx * ux + c.dy * uy; // +1 along the fan, -1 along the spoke
        let score = Math.abs(radial) * 6;
        nodesXY.forEach(([x, y], j) => {
          if (j !== gi && hit(c.box, x, y, 15)) score += 20;
        });
        for (const b of placed)
          if (!(c.box.x1 < b.x0 || c.box.x0 > b.x1 || c.box.y1 < b.y0 || c.box.y0 > b.y1)) score += 20;
        if (hit(c.box, cx, cy, 36)) score += 20;
        if (score < bestScore) {
          bestScore = score;
          best = c;
        }
      }
      placed.push(best.box);
      pillarLabels.set(g.pillar.id, { x: best.x, y: best.y, anchor: best.anchor });
    });
  }

  // j / k walk the ring (within the selected pillar when one is chosen)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && /INPUT|TEXTAREA/.test(t.tagName))) return;
      if (e.key !== 'j' && e.key !== 'k') return;
      e.preventDefault();
      const ring = nodes.filter((n) => !pillar || n.pillar === pillar);
      if (!ring.length) return;
      const i = shown ? ring.findIndex((n) => n.pb.id === shown.id) : -1;
      const next = ring[(i + (e.key === 'j' ? 1 : ring.length - 1) + ring.length) % ring.length]!;
      setFocus(next.pb.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nodes, pillar, shown, setFocus]);

  return (
    <div className="gv">
      <div className="gv-chart" ref={boxRef} onMouseEnter={() => setInside(true)} onMouseLeave={() => setInside(false)}>
        <svg
          width={size.w}
          height={size.h}
          className="gv-svg"
          role="img"
          aria-label="Coverage chart: target, pillars, playbooks and handoffs"
        >
          <circle className="gv-ring" cx={f(cx)} cy={f(cy)} r={f(R2)} />
          {/* target → pillar spokes */}
          {groups.map((g) => {
            const a = pillarAngle.get(g.pillar.id)!;
            const [px, py] = at(a, R1);
            const [mx, my] = at(a, R1 * 0.45);
            return (
              <path
                key={`s-${g.pillar.id}`}
                className={`gv-spoke${lit === g.pillar.id ? ' is-lit' : ''}`}
                d={`M${f(cx)},${f(cy)} Q${f(mx)},${f(my)} ${f(px)},${f(py)}`}
              />
            );
          })}
          {/* pillar → playbook fans */}
          {nodes.map((n) => {
            const pa = pillarAngle.get(n.pillar)!;
            const [px, py] = at(pa, R1);
            const [mx, my] = at(pa, R1 + (R2 - R1) * 0.55);
            const [qx, qy] = at(n.a, R2 - 6);
            const out = q && !matches(n.pb, q);
            return (
              <path
                key={`f-${n.pb.id}`}
                className={`gv-fan${lit === n.pillar ? ' is-lit' : ''}${isTextbook(n.pb) ? ' is-tb' : ''}${out ? ' is-out' : ''}`}
                d={`M${f(px)},${f(py)} Q${f(mx)},${f(my)} ${f(qx)},${f(qy)}`}
              />
            );
          })}
          {/* handoff chords */}
          {shownHandoffs.map((h, i) => {
            const s = byId.get(h.from);
            const d = byId.get(h.to);
            if (!s || !d) return null;
            const [x1, y1] = at(s.a, R2 - 8);
            const [x2, y2] = at(d.a, R2 - 8);
            const hot = shown !== null && (h.from === shown.id || h.to === shown.id);
            return (
              <path
                key={`h-${i}`}
                className={`gv-chord chord-${h.handoff.on}${hot ? ' is-hot' : ''}`}
                d={`M${f(x1)},${f(y1)} Q${f(cx)},${f(cy)} ${f(x2)},${f(y2)}`}
              />
            );
          })}
          {/* playbook nodes */}
          {nodes.map((n) => {
            const [x, y] = at(n.a, R2);
            const on = shown?.id === n.pb.id;
            const labelled = labelAll || labelPillar === n.pillar || on || touches(n.pb.id);
            // names run in full where they have room: the pillar turned to three o'clock, and the focused leaf
            const full = labelPillar === n.pillar || on;
            const out = q && !matches(n.pb, q);
            const wa = n.a + rot;
            const right = Math.cos(wa) >= 0;
            const [lx, ly] = at(n.a, R2 + 11);
            const deg = (wa * 180) / Math.PI + (right ? 0 : 180);
            // otherwise as many characters as fit before the chart's edge along the label's angle
            const cw = Math.abs(Math.cos(wa));
            const sw = Math.abs(Math.sin(wa));
            const roomX = cw > 0.01 ? (right ? size.w - lx - 8 : lx - 8) / cw : Infinity;
            const roomY = sw > 0.01 ? (Math.sin(wa) < 0 ? ly - 6 : size.h - 50 - ly) / sw : Infinity;
            const room = Math.max(8, Math.floor(Math.min(roomX, roomY) / 6.4));
            const tone = isTextbook(n.pb) ? 'tb' : isLabVerified(n.pb) ? 'ok' : 'un';
            return (
              <a
                key={n.pb.id}
                href={playbookHref(n.pb.id)}
                className={`gv-node node-${tone}${on ? ' is-on' : ''}${out ? ' is-out' : ''}${touches(n.pb.id) ? ' is-related' : ''}`}
                onMouseEnter={() => setFocus(n.pb.id)}
                onFocus={() => setFocus(n.pb.id)}
                aria-label={`${n.pb.id}: ${n.pb.title}`}
              >
                <title>{`${n.pb.id}\n${n.pb.title}`}</title>
                <circle className="gv-hit" cx={f(x)} cy={f(y)} r={9} />
                <circle className="gv-dot" cx={f(x)} cy={f(y)} r={on ? 5.5 : 4} />
                {worst(n.pb) === 'destructive' && <circle className="gv-hazard" cx={f(x)} cy={f(y)} r={1.7} />}
                {labelled && (
                  <text
                    className="gv-label"
                    x={f(lx)}
                    y={f(ly)}
                    transform={`rotate(${f(deg)} ${f(lx)} ${f(ly)})`}
                    textAnchor={right ? 'start' : 'end'}
                    dominantBaseline="middle"
                  >
                    {full || n.pb.id.length <= room ? n.pb.id : `${n.pb.id.slice(0, room - 1)}…`}
                  </text>
                )}
              </a>
            );
          })}
          {/* pillar nodes */}
          {groups.map((g) => {
            const a = pillarAngle.get(g.pillar.id)!;
            const [px, py] = at(a, R1);
            const lab = pillarLabels.get(g.pillar.id)!;
            const core = g.all.filter((p) => !isTextbook(p)).length;
            const on = pillar === g.pillar.id;
            return (
              <g
                key={`p-${g.pillar.id}`}
                className={`gv-pillar${on ? ' is-on' : ''}${lit === g.pillar.id ? ' is-lit' : ''}`}
                role="button"
                tabIndex={0}
                aria-pressed={on}
                aria-label={`${g.pillar.label}: ${core} core playbooks`}
                onClick={() => onPillar(on ? null : g.pillar.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onPillar(on ? null : g.pillar.id);
                  }
                }}
                onMouseEnter={() => setHoverPillar(g.pillar.id)}
                onMouseLeave={() => setHoverPillar(null)}
              >
                <circle cx={f(px)} cy={f(py)} r={on ? 16 : 13} />
                <text x={f(px)} y={f(py)} textAnchor="middle" dominantBaseline="central" className="gv-pn">
                  {g.shown.length}
                </text>
                <text x={f(lab.x)} y={f(lab.y)} textAnchor={lab.anchor} dominantBaseline="central" className="gv-pl">
                  {PILLAR_SHORT[g.pillar.id] ?? g.pillar.label}
                </text>
              </g>
            );
          })}
          <g className="gv-target">
            <circle cx={f(cx)} cy={f(cy)} r={34} />
            <text x={f(cx)} y={f(cy - 6)} textAnchor="middle" className="gv-tk">
              target
            </text>
            <text x={f(cx)} y={f(cy + 11)} textAnchor="middle" className="gv-tv">
              {[...new Set(ctx.bundle.playbooks.map((p) => p.target.kind))].join(' · ')}
            </text>
          </g>
        </svg>
        <div className="gv-legend" aria-label="Legend">
          <span>
            <i className="lg-node node-ok" /> lab_verified
          </span>
          <span>
            <i className="lg-node node-un" /> unverified
          </span>
          <span>
            <i className="lg-node node-tb" /> textbook
          </span>
          <span>
            <i className="lg-haz" /> has a destructive step
          </span>
          <span>
            <i className="lg-chord" /> handoff
          </span>
          {shownHandoffs.length < handoffs.length && (
            <span className="gv-hidden-ho">
              {handoffs.length - shownHandoffs.length} of {handoffs.length} handoffs involve hidden textbook playbooks{' '}
              <button type="button" className="link-btn" onClick={ctx.onShowTextbook}>
                show
              </button>
            </span>
          )}
        </div>
      </div>

      <div className="gv-side">
        <Preview pb={shown} ctx={ctx} compact />
        {sideGroup && (
          <section className="gv-list" aria-label={sideGroup.pillar.label}>
            <header className="gv-list-head">
              <span className="gv-list-name">{sideGroup.pillar.label}</span>
              <code className="grp-ns">{pillarNamespace(sideGroup.pillar)}</code>
            </header>
            <ul>
              {sideGroup.shown.map((pb) => (
                <li key={pb.id}>
                  <a
                    href={playbookHref(pb.id)}
                    className={`gv-li${shown?.id === pb.id ? ' is-on' : ''}${q && !matches(pb, q) ? ' is-out' : ''}`}
                    onMouseEnter={() => setFocus(pb.id)}
                    onFocus={() => setFocus(pb.id)}
                  >
                    <i className={`lg-node node-${isTextbook(pb) ? 'tb' : isLabVerified(pb) ? 'ok' : 'un'}`} />
                    {pb.id}
                  </a>
                </li>
              ))}
            </ul>
            {sideGroup.hidden.length > 0 && <HiddenNote g={sideGroup} onShow={ctx.onShowTextbook} />}
          </section>
        )}
      </div>
    </div>
  );
}
