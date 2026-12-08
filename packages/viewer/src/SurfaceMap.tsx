import { useEffect, useMemo, useState } from 'react';
import { ArrowDownIcon, ArrowUpRightIcon, ChevronRightIcon } from './icons.tsx';
import {
  IMPACT_ORDER,
  PILLAR_SHORT,
  allHandoffs,
  groupByPillar,
  impactMix,
  isLabVerified,
  isTextbook,
  matches,
  pillarNamespace,
  provenanceRank,
  type HandoffRef,
  type PillarGroup,
} from './model.ts';
import { BreakPath, Proof, StepPath, StepStrip, playbookHref } from './parts.tsx';
import { SignalText } from './PlaybookView.tsx';
import { GraphView } from './GraphView.tsx';
import type { KbBundle, Playbook } from './types.ts';

export type MapView = 'list' | 'graph';

/** Rows a pillar shows in the all-pillars index before it folds into "+N more". */
const CAP = 5;

export interface MapCtx {
  bundle: KbBundle;
  groups: PillarGroup[];
  handoffs: HandoffRef[];
  shownHandoffs: HandoffRef[];
  query: string;
  focus: Playbook | null;
  setFocus: (id: string | null) => void;
  pillar: string | null;
  onPillar: (id: string | null) => void;
  onShowTextbook: () => void;
  onQuery: (q: string) => void;
}

export function SurfaceMap({
  bundle,
  view,
  showTextbook,
  onShowTextbook,
  query,
  onQuery,
  pillar,
  onPillar,
  onStatus,
}: {
  bundle: KbBundle;
  view: MapView;
  showTextbook: boolean;
  onShowTextbook: (v: boolean) => void;
  query: string;
  onQuery: (q: string) => void;
  pillar: string | null;
  onPillar: (id: string | null) => void;
  onStatus: (pb: Playbook | null) => void;
}) {
  const groups = useMemo(() => groupByPillar(bundle.playbooks, showTextbook), [bundle, showTextbook]);
  const handoffs = useMemo(() => allHandoffs(bundle), [bundle]);
  const visible = useMemo(() => new Set(groups.flatMap((g) => g.shown.map((p) => p.id))), [groups]);
  const shownHandoffs = useMemo(
    () => handoffs.filter((h) => visible.has(h.from) && visible.has(h.to)),
    [handoffs, visible],
  );
  const [focusId, setFocusId] = useState<string | null>(null);
  const focus = (focusId && bundle.playbooks.find((p) => p.id === focusId)) || null;

  useEffect(() => onStatus(focus), [focus, onStatus]);

  const ctx: MapCtx = {
    bundle,
    groups,
    handoffs,
    shownHandoffs,
    query: query.trim(),
    focus,
    setFocus: setFocusId,
    pillar,
    onPillar,
    onShowTextbook: () => onShowTextbook(true),
    onQuery,
  };

  return (
    <div className="map">
      <Overview ctx={ctx} showTextbook={showTextbook} cells={view === 'list'} />
      {view === 'list' ? <ListView ctx={ctx} /> : <GraphView ctx={ctx} />}
    </div>
  );
}

/* ───────────────────────── overview: fixed size, whatever the KB grows to ───────────────────────── */

function Overview({ ctx, showTextbook, cells }: { ctx: MapCtx; showTextbook: boolean; cells: boolean }) {
  const { bundle, groups, handoffs, pillar, onPillar } = ctx;
  const core = bundle.playbooks.filter((p) => !isTextbook(p));
  const verified = core.filter(isLabVerified).length;
  const textbook = bundle.playbooks.length - core.length;
  const signals = new Set(bundle.playbooks.flatMap((p) => p.surface?.required_signals ?? []));
  const kinds = [...new Set(bundle.playbooks.map((p) => p.target.kind))];

  return (
    <section className="ov" aria-label="Coverage by signal pillar">
      <div className="ov-line">
        <h1 className="ov-target">
          <span className="ov-target-k">target</span> {kinds.join(' · ')}
        </h1>
        <p className="ov-facts">
          <span>
            <b>{core.length}</b> core
          </span>
          <span>
            <b className="t-ok">
              {verified}/{core.length}
            </b>{' '}
            lab_verified
          </span>
          <span>
            <b className="t-tb">{textbook}</b> textbook {showTextbook ? 'shown' : 'hidden'}
          </span>
          <span>
            <b>{groups.length}</b> pillars
          </span>
          <span>
            <b>{signals.size}</b> signals
          </span>
          <span>
            <b className="t-hand">{handoffs.length}</b> handoffs
          </span>
        </p>
        <span className="spacer" />
        <span className="ov-ramp" aria-label="Impact, shallow to deep">
          impact
          {IMPACT_ORDER.map((k) => (
            <span key={k} className="ov-ramp-k">
              <i className={`mix-${k}`} />
              {k}
            </span>
          ))}
        </span>
        <button
          type="button"
          className={`ov-all${pillar === null ? ' is-on' : ''}`}
          aria-pressed={pillar === null}
          onClick={() => onPillar(null)}
        >
          All pillars
        </button>
      </div>
      {cells && (
        <div className="ov-cells" role="group" aria-label="Pillars">
          {groups.map((g) => {
            const coreN = g.all.filter((p) => !isTextbook(p)).length;
            const tb = g.all.length - coreN;
            const lab = g.all.filter((p) => !isTextbook(p) && isLabVerified(p)).length;
            const mix = impactMix(g.shown);
            const on = pillar === g.pillar.id;
            return (
              <button
                key={g.pillar.id}
                type="button"
                className={`cell${on ? ' is-on' : ''}${g.shown.length === 0 ? ' is-empty' : ''}`}
                aria-pressed={on}
                onClick={() => onPillar(on ? null : g.pillar.id)}
                title={`${g.pillar.label} · ${pillarNamespace(g.pillar)}`}
              >
                <span className="cell-name">{PILLAR_SHORT[g.pillar.id] ?? g.pillar.label}</span>
                <span className="cell-n">
                  <span className="cell-count">{coreN}</span>
                  {tb > 0 && <span className="cell-tb">+{tb} textbook</span>}
                  <span className="spacer" />
                  {coreN > 0 && (
                    <span className="cell-lab" title="lab_verified / core">
                      {lab}/{coreN}
                    </span>
                  )}
                </span>
                <span className="mix" aria-hidden="true">
                  {IMPACT_ORDER.map((k) =>
                    mix[k] ? <i key={k} className={`mix-${k}`} style={{ flexGrow: mix[k] }} /> : null,
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ───────────────────────── list view: table + preview ───────────────────────── */

type SortKey = 'id' | 'steps' | 'proof';

function ListView({ ctx }: { ctx: MapCtx }) {
  const { groups, query, pillar, focus, setFocus } = ctx;
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({
    key: 'proof',
    dir: 1,
  });

  const sorter = (a: Playbook, b: Playbook): number => {
    let d = 0;
    if (sort.key === 'id') d = a.id.localeCompare(b.id);
    else if (sort.key === 'steps') d = a.steps.length - b.steps.length;
    else
      d =
        provenanceRank(a) - provenanceRank(b) ||
        (b.verified_against.date ?? '').localeCompare(a.verified_against.date ?? '');
    return (d || a.id.localeCompare(b.id)) * sort.dir;
  };

  const scoped = pillar ? groups.filter((g) => g.pillar.id === pillar) : groups;
  const sections = scoped.map((g) => {
    const rows = g.shown.filter((p) => matches(p, query)).sort(sorter);
    const capped = !pillar && !query && rows.length > CAP + 1;
    return {
      g,
      rows: capped ? rows.slice(0, CAP) : rows,
      more: capped ? rows.length - CAP : 0,
    };
  });
  const visibleRows = sections.flatMap((s) => s.rows);
  const total = visibleRows.length;
  const anyHo = visibleRows.some((p) => ctx.shownHandoffs.some((h) => h.from === p.id || h.to === p.id));

  // keep a playbook in the preview: the focused one if still visible, else the first row
  const preview = focus && visibleRows.includes(focus) ? focus : (visibleRows[0] ?? null);

  // j / k walk the rows; the row link takes focus so Enter opens it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && /INPUT|TEXTAREA/.test(t.tagName))) return;
      if (e.key !== 'j' && e.key !== 'k') return;
      e.preventDefault();
      const i = preview ? visibleRows.indexOf(preview) : -1;
      const next = visibleRows[e.key === 'j' ? Math.min(visibleRows.length - 1, i + 1) : Math.max(0, i - 1)];
      if (!next) return;
      setFocus(next.id);
      document.querySelector<HTMLElement>(`[data-pb="${CSS.escape(next.id)}"]`)?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview, visibleRows, setFocus]);

  const head = (key: SortKey, label: string) => (
    <button
      type="button"
      className={`th-btn${sort.key === key ? ' is-on' : ''}`}
      onClick={() =>
        setSort((s) => ({
          key,
          dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1,
        }))
      }
      aria-label={`Sort by ${label}`}
    >
      {label}
      {sort.key === key && <ArrowDownIcon size={10} className={`th-dir${sort.dir === 1 ? ' is-asc' : ''}`} />}
    </button>
  );

  return (
    <div className={`lv${anyHo ? '' : ' no-ho'}`}>
      <div className="lv-table" role="table" aria-label="Playbooks">
        <div className="lv-head" role="row">
          <span role="columnheader">{head('id', 'playbook')}</span>
          <span role="columnheader" className="lv-h-title">
            title
          </span>
          <span role="columnheader">{head('steps', 'steps')}</span>
          <span role="columnheader" className="lv-h-ho">
            handoffs
          </span>
          <span role="columnheader" className="lv-h-proof">
            {head('proof', 'proof')}
          </span>
        </div>
        {total === 0 && (
          <div className="empty">
            <p>
              No playbook {pillar ? 'in this pillar ' : ''}matches <code>{query}</code>.
            </p>
            <div className="empty-actions">
              <button type="button" className="pill-btn" onClick={() => ctx.onQuery('')}>
                Clear filter
              </button>
              {pillar && (
                <button type="button" className="pill-btn" onClick={() => ctx.onPillar(null)}>
                  Search all pillars
                </button>
              )}
            </div>
          </div>
        )}
        {sections.map(({ g, rows, more }) =>
          rows.length === 0 && (query || g.hidden.length === 0) ? null : (
            <section key={g.pillar.id} className="grp" aria-label={g.pillar.label}>
              {!pillar && (
                <header className="grp-head">
                  <button type="button" className="grp-name" onClick={() => ctx.onPillar(g.pillar.id)}>
                    {g.pillar.label}
                  </button>
                  <code className="grp-ns">{pillarNamespace(g.pillar)}</code>
                  <span className="spacer" />
                  <span className="grp-n">{g.shown.length}</span>
                </header>
              )}
              {rows.map((pb) => (
                <Row key={pb.id} pb={pb} ctx={ctx} on={preview?.id === pb.id} />
              ))}
              {more > 0 && (
                <button type="button" className="grp-more" onClick={() => ctx.onPillar(g.pillar.id)}>
                  {more} more in {PILLAR_SHORT[g.pillar.id] ?? g.pillar.label}
                  <ChevronRightIcon size={11} />
                </button>
              )}
              {g.hidden.length > 0 && <HiddenNote g={g} onShow={ctx.onShowTextbook} />}
            </section>
          ),
        )}
      </div>
      <Preview pb={preview} ctx={ctx} />
    </div>
  );
}

export function HiddenNote({ g, onShow }: { g: PillarGroup; onShow: () => void }) {
  return (
    <p className="hidden-note">
      <span className="hidden-n">{g.hidden.length} textbook hidden</span>{' '}
      <span className="hidden-ids">{g.hidden.map((p) => p.id).join(', ')}</span>{' '}
      <button type="button" className="link-btn" onClick={onShow}>
        show
      </button>
    </p>
  );
}

function Row({ pb, ctx, on }: { pb: Playbook; ctx: MapCtx; on: boolean }) {
  const out = ctx.shownHandoffs.filter((h) => h.from === pb.id);
  const inn = ctx.shownHandoffs.filter((h) => h.to === pb.id);
  const related =
    ctx.focus !== null &&
    ctx.focus.id !== pb.id &&
    ctx.shownHandoffs.some(
      (h) => (h.from === ctx.focus!.id && h.to === pb.id) || (h.to === ctx.focus!.id && h.from === pb.id),
    );
  return (
    <a
      role="row"
      className={`row${on ? ' is-on' : ''}${related ? ' is-related' : ''}${isTextbook(pb) ? ' is-tb' : ''}`}
      href={playbookHref(pb.id)}
      data-pb={pb.id}
      title={`${pb.id}\n${pb.title}`}
      onMouseEnter={() => ctx.setFocus(pb.id)}
      onFocus={() => ctx.setFocus(pb.id)}
    >
      <span role="cell" className="row-id">
        {pb.id}
      </span>
      <span role="cell" className="row-title">
        {pb.title}
      </span>
      <span role="cell" className="row-strip">
        <StepStrip pb={pb} />
      </span>
      <span role="cell" className="row-ho">
        {(out.length > 0 || inn.length > 0) && (
          <span
            className="ho-mark"
            title={[
              ...out.map((h) => `hands off to ${h.to} (on_${h.handoff.on})`),
              ...inn.map((h) => `receives from ${h.from} (on_${h.handoff.on})`),
            ].join('\n')}
          >
            <ArrowUpRightIcon size={11} />
            {out.length > 0 && `${new Set(out.map((h) => h.to)).size} out`}
            {out.length > 0 && inn.length > 0 && ' · '}
            {inn.length > 0 && `${inn.length} in`}
          </span>
        )}
      </span>
      <span role="cell" className="row-proof">
        <Proof pb={pb} short />
      </span>
    </a>
  );
}

/* ───────────────────────── preview ───────────────────────── */

export function Preview({ pb, ctx, compact }: { pb: Playbook | null; ctx: MapCtx; compact?: boolean }) {
  if (!pb) {
    return (
      <aside className={`pv${compact ? ' pv-compact' : ''}`} aria-label="Preview">
        <p className="pv-empty">Hover or press j / k to preview a playbook.</p>
      </aside>
    );
  }
  const v = pb.verified_against;
  const out = ctx.handoffs.filter((h) => h.from === pb.id);
  const inn = ctx.handoffs.filter((h) => h.to === pb.id);
  return (
    <aside className={`pv${compact ? ' pv-compact' : ''}`} aria-label={`Preview of ${pb.id}`} aria-live="polite">
      <div className="pv-in" key={pb.id}>
        <h2 className="pv-title">{pb.title}</h2>
        <p className="pv-meta">
          <code>{pb.id}</code>
          <span className={`tier ${isTextbook(pb) ? 'tier-tb' : 'tier-core'}`}>
            {isTextbook(pb) ? 'textbook' : 'core'}
          </span>
        </p>
        <p className={`pv-proof ${isLabVerified(pb) ? 'is-ok' : ''}`}>
          <Proof pb={pb} />
          {v.target_lab && (
            <code className="pv-lab">
              <BreakPath text={v.target_lab} />
            </code>
          )}
          {!v.target_lab && v.source && (
            <span className="pv-lab">
              <BreakPath text={v.source} />
            </span>
          )}
        </p>
        {!compact && <p className="pv-summary">{pb.summary.trim()}</p>}

        <h3 className="pv-h">Required signals</h3>
        <ul className="pv-sigs">
          {(pb.surface?.required_signals ?? []).map((s) => (
            <li key={s}>
              <button type="button" className="sig-btn" onClick={() => ctx.onQuery(s)} title={`Filter by ${s}`}>
                <SignalText s={s} />
              </button>
            </li>
          ))}
        </ul>

        <h3 className="pv-h">
          Steps <span className="pv-n">{pb.steps.length}</span>
        </h3>
        <StepPath pb={pb} />

        {(out.length > 0 || inn.length > 0) && (
          <>
            <h3 className="pv-h">Handoffs</h3>
            <ul className="pv-ho">
              {out.map((h, i) => (
                <li key={`o${i}`}>
                  <a href={playbookHref(h.to)} className="pv-ho-a">
                    <span className="pv-ho-dir">on_{h.handoff.on}</span>
                    <ArrowUpRightIcon size={11} />
                    <code>{h.to}</code>
                  </a>
                </li>
              ))}
              {inn.map((h, i) => (
                <li key={`i${i}`}>
                  <a href={playbookHref(h.from)} className="pv-ho-a is-in">
                    <span className="pv-ho-dir">from</span>
                    <code>{h.from}</code>
                    <span className="pv-ho-dir">on_{h.handoff.on}</span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="pv-foot">
        <a className="open-btn" href={playbookHref(pb.id)}>
          Open playbook <kbd>↵</kbd>
        </a>
      </div>
    </aside>
  );
}
