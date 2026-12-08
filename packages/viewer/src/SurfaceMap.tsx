import { useMemo, useState } from 'react';
import { Gutter, laneWidth, type Arc } from './Gutter.tsx';
import { ArrowUpRightIcon } from './icons.tsx';
import {
  LAYERS,
  allHandoffs,
  groupByPillar,
  isLabVerified,
  isTextbook,
  matches,
  pillarNamespace,
  type HandoffRef,
  type Layer,
  type PillarGroup,
} from './model.ts';
import { StepStrip, playbookHref } from './parts.tsx';
import { SignalText } from './PlaybookView.tsx';
import type { KbBundle, Playbook } from './types.ts';

export function SurfaceMap({
  bundle,
  showTextbook,
  onShowTextbook,
  query,
  onStatus,
}: {
  bundle: KbBundle;
  showTextbook: boolean;
  onShowTextbook: (v: boolean) => void;
  query: string;
  onStatus: (pb: Playbook | null) => void;
}) {
  const groups = useMemo(() => groupByPillar(bundle.playbooks, showTextbook), [bundle, showTextbook]);
  const handoffs = useMemo(() => allHandoffs(bundle), [bundle]);
  const [hoverPb, setHoverPb] = useState<string | null>(null);
  const [hoverSig, setHoverSig] = useState<string | null>(null);

  const visible = useMemo(() => new Set(groups.flatMap((g) => g.shown.map((p) => p.id))), [groups]);
  const shownHandoffs = useMemo(
    () => handoffs.filter((h) => visible.has(h.from) && visible.has(h.to)),
    [handoffs, visible],
  );
  const hiddenHandoffs = handoffs.length - shownHandoffs.length;

  const core = bundle.playbooks.filter((p) => !isTextbook(p));
  const verified = core.filter(isLabVerified).length;
  const textbook = bundle.playbooks.length - core.length;
  const signals = new Set(bundle.playbooks.flatMap((p) => p.surface?.required_signals ?? []));
  const kinds = [...new Set(bundle.playbooks.map((p) => p.target.kind))];
  const q = query.trim();
  const matchCount = q ? bundle.playbooks.filter((p) => visible.has(p.id) && matches(p, q)).length : null;

  const related = useMemo(() => {
    if (!hoverPb) return null;
    const s = new Set<string>([hoverPb]);
    for (const h of shownHandoffs) {
      if (h.from === hoverPb) s.add(h.to);
      if (h.to === hoverPb) s.add(h.from);
    }
    return s;
  }, [hoverPb, shownHandoffs]);

  const ctx: RowCtx = {
    query: q,
    hoverPb,
    hoverSig,
    related,
    handoffs: shownHandoffs,
    setHoverPb: (id) => {
      setHoverPb(id);
      onStatus(id ? (bundle.playbooks.find((p) => p.id === id) ?? null) : null);
    },
    setHoverSig,
  };

  return (
    <div className="map" onMouseLeave={() => setHoverSig(null)}>
      <section className="root" aria-label="Knowledge base coverage">
        <div className="root-head">
          <span className="root-node" aria-hidden="true" />
          <span className="eyebrow">Target</span>
          {kinds.map((k) => (
            <span key={k} className="root-kind">
              {k}
            </span>
          ))}
          <span className="root-flow">
            evidence <b>→</b> signal <b>→</b> pillar <b>→</b> playbook
          </span>
        </div>
        <dl className="stats">
          <Stat k="core playbooks" v={String(core.length)} />
          <Stat k="lab_verified" v={`${verified}/${core.length}`} tone="ok" />
          <Stat k={`textbook · ${showTextbook ? 'shown' : 'hidden'}`} v={String(textbook)} tone="dim" />
          <Stat k="signal pillars" v={String(groups.length)} />
          <Stat k="distinct signals" v={String(signals.size)} />
          <Stat
            k={hiddenHandoffs > 0 && shownHandoffs.length === 0 ? 'handoffs · hidden' : 'handoffs'}
            v={String(handoffs.length)}
            tone="hand"
          />
        </dl>
        <div className="root-legend" aria-label="Legend">
          <span className="lg-item">
            <span className="strip" aria-hidden="true">
              <i className="strip-step mark-read_only" />
              <i className="strip-step mark-state_changing" />
              <i className="strip-step mark-noisy" />
              <i className="strip-step mark-destructive" />
              <i className="strip-end end-positive" />
              <i className="strip-end end-negative" />
            </span>
            steps by impact: read_only · state_changing · noisy · destructive · end
          </span>
          <span className="lg-item">
            <span className="prov prov-ok">LAB</span> lab_verified
          </span>
          <span className="lg-item">
            <span className="prov prov-tb">TEXTBOOK</span> opt-in, unverified
          </span>
          <span className="lg-item">
            <i className="lg lg-handoff" /> handoff
          </span>
          {matchCount !== null && (
            <span className="lg-item lg-match">
              {matchCount} match{matchCount === 1 ? '' : 'es'} for <code>{q}</code>
            </span>
          )}
        </div>
      </section>

      <div className="cols">
        {LAYERS.map((layer) => (
          <LayerColumn
            key={layer.id}
            layer={layer}
            groups={groups.filter((g) => g.pillar.layer === layer.id)}
            ctx={ctx}
            onShowTextbook={() => onShowTextbook(true)}
            deps={[showTextbook, q]}
          />
        ))}
      </div>
    </div>
  );
}

function Stat({ k, v, tone }: { k: string; v: string; tone?: string }) {
  return (
    <div className={`stat${tone ? ` stat-${tone}` : ''}`}>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

interface RowCtx {
  query: string;
  hoverPb: string | null;
  hoverSig: string | null;
  related: Set<string> | null;
  handoffs: HandoffRef[];
  setHoverPb: (id: string | null) => void;
  setHoverSig: (s: string | null) => void;
}

function LayerColumn({
  layer,
  groups,
  ctx,
  onShowTextbook,
  deps,
}: {
  layer: Layer;
  groups: PillarGroup[];
  ctx: RowCtx;
  onShowTextbook: () => void;
  deps: unknown[];
}) {
  const [lanes, setLanes] = useState(0);
  const shown = groups.reduce((n, g) => n + g.shown.length, 0);
  const idsKey = groups.flatMap((g) => g.shown.map((p) => p.id)).join(' ');

  const arcs: Arc[] = useMemo(() => {
    const ids = new Set(idsKey.split(' '));
    return ctx.handoffs
        .filter((h) => ids.has(h.from) && ids.has(h.to))
        .map((h) => ({
          id: `${h.from}:${h.handoff.on}:${h.to}`,
          src: `pb:${h.from}`,
          dst: `pb:${h.to}`,
          kind: `handoff handoff-${h.handoff.on}`,
          bus: `on-${h.handoff.on}`,
          touches: [h.from, h.to],
        }));
  }, [ctx.handoffs, idsKey]);

  return (
    <section className="layer" aria-label={layer.label}>
      <header className="layer-head">
        <span className="layer-ns">{layer.namespaces}</span>
        <span className="layer-label">{layer.label}</span>
        <span className="spacer" />
        <span className="layer-count">{shown}</span>
      </header>
      <div className="layer-body" style={{ marginRight: lanes ? laneWidth(lanes) : 0 }}>
        {arcs.length > 0 && (
          <Gutter
            arcs={arcs}
            side="right"
            focus={ctx.hoverPb}
            deps={deps}
            onLanes={setLanes}
          />
        )}
        {groups.map((g) => (
          <PillarSection key={g.pillar.id} g={g} ctx={ctx} onShowTextbook={onShowTextbook} />
        ))}
      </div>
    </section>
  );
}

function PillarSection({ g, ctx, onShowTextbook }: { g: PillarGroup; ctx: RowCtx; onShowTextbook: () => void }) {
  const empty = g.shown.length === 0;
  return (
    <section className={`pillar${empty ? ' is-empty' : ''}`} aria-label={g.pillar.label}>
      <header className="pillar-head">
        <code className="pillar-ns">{pillarNamespace(g.pillar) || 'unclassified'}</code>
        <span className="pillar-label">{g.pillar.label}</span>
        <span className="spacer" />
        <span className="pillar-count">
          {g.shown.length}
          {g.hidden.length > 0 && <span className="pillar-hidden">+{g.hidden.length}</span>}
        </span>
      </header>
      {g.shown.length > 0 && (
        <ul className="rows">
          {g.shown.map((pb) => (
            <Row key={pb.id} pb={pb} ctx={ctx} />
          ))}
        </ul>
      )}
      {g.hidden.length > 0 && (
        <div className="hidden-note">
          <span className="hidden-count">
            {g.hidden.length} textbook hidden
          </span>
          <span className="hidden-ids">{g.hidden.map((p) => p.id).join(', ')}</span>
          <button type="button" className="link-btn" onClick={onShowTextbook}>
            show
          </button>
        </div>
      )}
    </section>
  );
}

function Row({ pb, ctx }: { pb: Playbook; ctx: RowCtx }) {
  const sigs = pb.surface?.required_signals ?? [];
  const textbook = isTextbook(pb);
  const out = ctx.handoffs.filter((h) => h.from === pb.id);
  const inn = ctx.handoffs.filter((h) => h.to === pb.id);
  const outTargets = [...new Set(out.map((h) => h.to))];

  let state = '';
  if (ctx.query && !matches(pb, ctx.query)) state = ' is-out';
  if (ctx.hoverSig) state = sigs.includes(ctx.hoverSig) ? ' is-sig' : ' is-out';
  if (ctx.related && !ctx.hoverSig) {
    if (pb.id === ctx.hoverPb) state += ' is-hover';
    else if (ctx.related.has(pb.id)) state += ' is-related';
  }

  return (
    <li className={`row-li${state}`}>
      <a
        className={`row${textbook ? ' row-tb' : ''}`}
        href={playbookHref(pb.id)}
        data-anchor={`pb:${pb.id}`}
        onMouseEnter={() => ctx.setHoverPb(pb.id)}
        onMouseLeave={() => ctx.setHoverPb(null)}
        onFocus={() => ctx.setHoverPb(pb.id)}
        onBlur={() => ctx.setHoverPb(null)}
      >
        <span className="row-top">
          <span className="row-id">{pb.id}</span>
          <span className="spacer" />
          {(out.length > 0 || inn.length > 0) && (
            <span
              className="row-ho"
              title={[
                ...outTargets.map((t) => `hands off to ${t}`),
                ...inn.map((h) => `receives from ${h.from} (on ${h.handoff.on})`),
              ].join('\n')}
            >
              <ArrowUpRightIcon size={11} />
              {out.length > 0 && <span>{outTargets.length} out</span>}
              {inn.length > 0 && <span>{inn.length} in</span>}
            </span>
          )}
          <StepStrip pb={pb} />
          {isLabVerified(pb) ? (
            <span className="prov prov-ok" title={`lab_verified ${pb.verified_against.date ?? ''}`}>
              LAB {pb.verified_against.date?.slice(5) ?? ''}
            </span>
          ) : textbook ? (
            <span className="prov prov-tb">TEXTBOOK</span>
          ) : (
            <span className="prov prov-un">UNVERIFIED</span>
          )}
        </span>
        <span className="row-title">{pb.title}</span>
        <span className="row-sigs">
          {sigs.map((s) => (
            <span
              key={s}
              className={`sig sig-sm${ctx.hoverSig === s ? ' is-on' : ''}`}
              onMouseEnter={() => ctx.setHoverSig(s)}
              onMouseLeave={() => ctx.setHoverSig(null)}
            >
              <SignalText s={s} />
            </span>
          ))}
        </span>
      </a>
    </li>
  );
}
