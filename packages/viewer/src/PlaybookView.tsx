import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Gutter, laneWidth, type Arc } from './Gutter.tsx';
import { ArrowDownIcon, ArrowUpRightIcon, CheckIcon, XIcon } from './icons.tsx';
import {
  allHandoffs,
  dataflow,
  isTextbook,
  listSteps,
  pad2,
  pillarNamespace,
  pillarOf,
  type ListedStep,
} from './model.ts';
import { BreakPath, ImpactTag, ProvenanceStamp, playbookHref, stepHref } from './parts.tsx';
import type { KbBundle, Playbook } from './types.ts';
import { CopyButton, Indicator, Prose, Var, WireLine } from './wire.tsx';

const BRANCH_LABEL = { success: 'on_success', failure: 'on_failure', completion: 'on_completion' } as const;
const BRANCH_ICON = { success: CheckIcon, failure: XIcon, completion: ArrowDownIcon } as const;
const OUTCOME_LABEL = { positive: 'END · positive', negative: 'END · negative', neutral: 'END' } as const;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function PlaybookView({
  playbook: pb,
  bundle,
  focusStep,
}: {
  playbook: Playbook;
  bundle: KbBundle;
  focusStep: string | null;
}) {
  const listed = useMemo(() => listSteps(pb), [pb]);
  const byId = useMemo(() => new Map(listed.map((l) => [l.step.id, l])), [listed]);
  const flow = useMemo(() => dataflow(pb), [pb]);
  const handoffs = useMemo(() => allHandoffs(bundle), [bundle]);
  const inbound = handoffs.filter((h) => h.to === pb.id);

  const [hoverStep, setHoverStep] = useState<string | null>(null);
  const [hoverVar, setHoverVar] = useState<string | null>(null);
  const [lanes, setLanes] = useState(1);
  const scrollRef = useRef<HTMLElement>(null);

  const arcs: Arc[] = useMemo(
    () =>
      listed.flatMap((l) =>
        l.branches
          .filter((b) => byId.has(b.to))
          .map((b) => ({
            id: `${b.from}:${b.kind}:${b.to}`,
            src: `src:${b.from}:${b.kind}:${b.to}`,
            dst: `dst:${b.to}`,
            kind: b.kind,
            bus: b.kind,
            touches: [b.from, b.to],
          })),
      ),
    [listed, byId],
  );

  // scroll to a step named in the route (#/playbook/<id>/<step>), else to the top
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (!focusStep) {
      scroller.scrollTop = 0;
      return;
    }
    const el = document.getElementById(`step-${focusStep}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
  }, [focusStep, pb.id]);

  // j / k walk the listing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && /INPUT|TEXTAREA/.test(t.tagName))) return;
      if (e.key !== 'j' && e.key !== 'k') return;
      e.preventDefault();
      const cur = focusStep ? (byId.get(focusStep)?.n ?? 0) : 0;
      const next = e.key === 'j' ? Math.min(listed.length, cur + 1) : Math.max(1, cur - 1);
      const target = listed[next - 1];
      if (target) window.location.replace(stepHref(pb.id, target.step.id));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [byId, focusStep, listed, pb.id]);

  const varStyle = hoverVar
    ? `.pbv .w-var[data-var="${hoverVar}"]{background:var(--var-hl);outline:1px solid var(--var);}
       .pbv .df-var[data-var="${hoverVar}"]{color:var(--ink);border-color:var(--var);}`
    : '';

  return (
    <div className="pbv">
      {varStyle && <style>{varStyle}</style>}
      <Meta
        pb={pb}
        listed={listed}
        flow={flow}
        inbound={inbound}
        focusStep={focusStep}
        onHoverVar={setHoverVar}
        onHoverStep={setHoverStep}
      />

      <main className="pbv-main" ref={scrollRef} aria-label="Decision listing">
        <div className="listing-head">
          <h2 className="listing-title">{listed.length} steps</h2>
          <span className="listing-sub">main path top to bottom, ends last, pivots drawn in the gutter</span>
          <span className="spacer" />
          <span className="legend-arcs">
            <i className="lg lg-success" /> on_success
            <i className="lg lg-failure" /> on_failure
            <i className="lg lg-completion" /> on_completion
            <i className="lg lg-handoff" /> handoff
          </span>
        </div>

        <div className="listing" style={{ marginLeft: laneWidth(lanes) + 8 }}>
          <Gutter arcs={arcs} side="left" focus={hoverStep} deps={[pb.id]} onLanes={setLanes} />
          {listed.map((l) => (
            <StepBlock
              key={l.step.id}
              l={l}
              pb={pb}
              byId={byId}
              bundle={bundle}
              isFocus={focusStep === l.step.id}
              onHover={setHoverStep}
            />
          ))}
        </div>
      </main>
    </div>
  );
}

/* ───────────────────────── step block ───────────────────────── */

function StepBlock({
  l,
  pb,
  byId,
  bundle,
  isFocus,
  onHover,
}: {
  l: ListedStep;
  pb: Playbook;
  byId: Map<string, ListedStep>;
  bundle: KbBundle;
  isFocus: boolean;
  onHover: (id: string | null) => void;
}) {
  const s = l.step;
  const indicatorNotes = (s.success_indicators ?? []).filter((x) => x.note?.trim());
  const ref = (id: string) => byId.get(id);

  if (l.isTerminal) {
    return (
      <article
        id={`step-${s.id}`}
        tabIndex={-1}
        className={`blk blk-end end-${l.outcome}${isFocus ? ' is-focus' : ''}`}
        onMouseEnter={() => onHover(s.id)}
        onMouseLeave={() => onHover(null)}
      >
        <header className="blk-head" data-anchor={`dst:${s.id}`}>
          <a className="blk-n" href={stepHref(pb.id, s.id)} aria-label={`Link to step ${l.n}`}>
            {pad2(l.n)}
          </a>
          <span className="blk-id">{s.id}</span>
          <span className={`end-tag end-tag-${l.outcome}`}>{OUTCOME_LABEL[l.outcome ?? 'neutral']}</span>
          <span className="spacer" />
          <span className="blk-in">
            {l.incoming.length > 0 && `← ${l.incoming.map((b) => pad2(ref(b.from)?.n ?? 0)).join(' ')}`}
          </span>
        </header>
        <div className="blk-body">
          <p className="blk-intent">
            <Prose text={s.intent.replace(/^Terminal\s*[-–—]\s*/i, '')} />
          </p>
          {s.notes && (
            <Field label="Note" tone="note">
              <Prose text={s.notes} />
            </Field>
          )}
        </div>
      </article>
    );
  }

  return (
    <article
      id={`step-${s.id}`}
      tabIndex={-1}
      className={`blk impact-${s.impact}${isFocus ? ' is-focus' : ''}`}
      onMouseEnter={() => onHover(s.id)}
      onMouseLeave={() => onHover(null)}
    >
      <header className="blk-head" data-anchor={`dst:${s.id}`}>
        <a className="blk-n" href={stepHref(pb.id, s.id)} aria-label={`Link to step ${l.n}`}>
          {pad2(l.n)}
        </a>
        <span className="blk-id">{s.id}</span>
        {l.isStart && <span className="start-tag">START</span>}
        <span className="spacer" />
        {l.incoming.length > 0 && !l.isStart && (
          <span className="blk-in" title="jumped to from">
            ← {l.incoming.map((b) => pad2(ref(b.from)?.n ?? 0)).join(' ')}
          </span>
        )}
        <ImpactTag impact={s.impact} />
      </header>

      <div className="blk-body">
        <p className="blk-intent">
          <Prose text={s.intent} />
        </p>

        {s.condition && (
          <Field label="When">
            <Prose text={s.condition} />
          </Field>
        )}

        {s.session && (
          <Field label="Session">
            {s.session.opens && (
              <span className="sess">
                opens <code>{s.session.opens}</code>
              </span>
            )}
            {s.session.continues && (
              <span className="sess">
                continues <code>{s.session.continues}</code>
              </span>
            )}
          </Field>
        )}

        {(s.payloads?.length ?? 0) > 0 && (
          <Field label="Send" tone="wire">
            <ol className="wire">
              {s.payloads!.map((p, i) => (
                <li key={i} className="wire-line">
                  <span className="wire-no">{i + 1}</span>
                  <code className="wire-text">
                    <WireLine text={p} />
                  </code>
                  <CopyButton text={p} label={`Copy payload ${i + 1}`} />
                </li>
              ))}
            </ol>
            {s.injection_risk && (
              <div className="inj">injection_risk: payloads carry attacker-controlled content into the target</div>
            )}
          </Field>
        )}

        {(s.success_indicators?.length ?? 0) > 0 && (
          <Field label="Expect">
            {s.success_indicators!.map((si, i) => (
              <Indicator key={i} si={si} />
            ))}
          </Field>
        )}

        {(s.notes || indicatorNotes.length > 0) && (
          <Field label="Gotcha" tone="note">
            {indicatorNotes.map((si, i) => (
              <p key={i}>
                <Prose text={si.note!} />
              </p>
            ))}
            {s.notes && (
              <p>
                <Prose text={s.notes} />
              </p>
            )}
          </Field>
        )}

        {((s.consumes?.length ?? 0) > 0 || (s.captures?.length ?? 0) > 0) && (
          <Field label="Data">
            <span className="df">
              {(s.consumes ?? []).map((v) => (
                <span key={`in-${v}`} className="df-var df-in" data-var={v} title={`consumes ${v}`}>
                  <span className="df-arrow">in</span> {v}
                </span>
              ))}
              {(s.captures ?? []).map((c) => (
                <span
                  key={`out-${c.name}`}
                  className="df-var df-out"
                  data-var={c.name}
                  title={`captures ${c.name}${c.from ? ` from ${c.from}` : ''}${c.description ? `: ${c.description}` : ''}`}
                >
                  <span className="df-arrow">out</span> {c.name}
                  {c.from && <span className="df-from">← {c.from}</span>}
                </span>
              ))}
            </span>
          </Field>
        )}

        <Field label="Next">
          <div className="branches">
            {l.branches.map((b) => {
              const t = ref(b.to);
              return (
                <a
                  key={`${b.kind}:${b.to}`}
                  className={`br br-${b.kind}`}
                  href={stepHref(pb.id, b.to)}
                  data-anchor={`src:${b.from}:${b.kind}:${b.to}`}
                  onClick={(e) => {
                    e.preventDefault();
                    window.location.replace(stepHref(pb.id, b.to));
                  }}
                >
                  <span className="br-glyph" aria-hidden="true">
                    {(() => {
                      const I = BRANCH_ICON[b.kind];
                      return <I size={11} />;
                    })()}
                  </span>
                  <span className="br-kind">{BRANCH_LABEL[b.kind]}</span>
                  <span className="br-to">
                    {t ? <span className="br-n">{pad2(t.n)}</span> : null}
                    {b.to}
                    {!t && <span className="br-missing"> (no such step)</span>}
                  </span>
                </a>
              );
            })}
            {(s.pivots?.handoffs ?? []).map((h, i) => {
              const target = bundle.playbooks.find((p) => p.id === h.target_playbook);
              return (
                <a key={`h${i}`} className="br br-handoff" href={playbookHref(h.target_playbook)}>
                  <span className="br-glyph" aria-hidden="true">
                    <ArrowUpRightIcon size={12} />
                  </span>
                  <span className="br-kind">on_{h.on}</span>
                  <span className="br-to">
                    <span className="br-n">handoff</span>
                    {h.target_playbook}
                    {!target && <span className="br-missing"> (not in bundle)</span>}
                  </span>
                  {(h.condition || h.pass_vars) && (
                    <span className="br-detail">
                      {h.condition && <span className="br-cond">{h.condition}</span>}
                      {h.pass_vars &&
                        Object.entries(h.pass_vars).map(([from, to]) => (
                          <span key={from} className="br-pass">
                            pass <code>{from}</code> as <code>{to}</code>
                          </span>
                        ))}
                    </span>
                  )}
                </a>
              );
            })}
          </div>
        </Field>
      </div>
    </article>
  );
}

function Field({ label, tone, children }: { label: string; tone?: string; children: ReactNode }) {
  return (
    <div className={`fld${tone ? ` fld-${tone}` : ''}`}>
      <div className="fld-label">{label}</div>
      <div className="fld-body">{children}</div>
    </div>
  );
}

/* ───────────────────────── metadata column ───────────────────────── */

function Meta({
  pb,
  listed,
  flow,
  inbound,
  focusStep,
  onHoverVar,
  onHoverStep,
}: {
  pb: Playbook;
  listed: ListedStep[];
  flow: ReturnType<typeof dataflow>;
  inbound: ReturnType<typeof allHandoffs>;
  focusStep: string | null;
  onHoverVar: (v: string | null) => void;
  onHoverStep: (v: string | null) => void;
}) {
  const textbook = isTextbook(pb);
  const pillar = pillarOf(pb);
  const num = new Map(listed.map((l) => [l.step.id, pad2(l.n)]));
  const outbound = pb.steps.flatMap((s) => (s.pivots?.handoffs ?? []).map((h) => ({ s, h })));
  const vars = [...flow.values()];
  const declared = new Map((pb.variables ?? []).map((v) => [v.name, v]));

  return (
    <aside className="pbv-meta" aria-label="Playbook metadata">
      <h1 className="meta-title">{pb.title}</h1>
      <div className="meta-id">
        <code>{pb.id}</code>
        <CopyButton text={pb.id} label="Copy playbook id" />
      </div>
      <p className="meta-line">
        <span className={`tier ${textbook ? 'tier-tb' : 'tier-core'}`}>{textbook ? 'textbook' : 'core'}</span>
        <span>{pb.category}</span>
        <span>target {pb.target.kind}</span>
        <span>schema {pb.schema_version}</span>
      </p>

      <ProvenanceStamp pb={pb} />
      {textbook && (
        <p className="meta-hint">
          Textbook playbooks are opt-in: agents only see them when they ask for textbook techniques.
        </p>
      )}

      <p className="meta-summary">
        <Prose text={pb.summary} />
      </p>

      <section className="meta-sec">
        <h2>Triggering surface</h2>
        {pb.surface?.description && (
          <p className="meta-p">
            <Prose text={pb.surface.description} />
          </p>
        )}
        <div className="sig-list">
          {(pb.surface?.required_signals ?? []).map((s) => (
            <code key={s} className="sig">
              <SignalText s={s} />
            </code>
          ))}
        </div>
        <div className="meta-pillar">
          <a href="#/" className="meta-pillar-link">
            pillar <code>{pillarNamespace(pillar) || pillar.id}</code> · {pillar.label}
          </a>
        </div>
      </section>

      {vars.length > 0 && (
        <section className="meta-sec">
          <h2>
            Variables <span className="count">{vars.length}</span>
          </h2>
          <table className="vars">
            <tbody>
              {vars.map((v) => {
                const d = declared.get(v.name);
                return (
                  <tr key={v.name} onMouseEnter={() => onHoverVar(v.name)} onMouseLeave={() => onHoverVar(null)}>
                    <td className="vars-name">
                      <Var name={v.name} />
                      <div className="vars-flags">
                        {d?.type && <span>{d.type}</span>}
                        {d?.external && <span className="flag-ext">external</span>}
                        {d?.constant && <span>constant</span>}
                        {!d && <span className="flag-undeclared">undeclared</span>}
                      </div>
                      {d?.description && <div className="vars-desc">{d.description}</div>}
                    </td>
                    <td className="vars-flow">
                      <div>
                        <span className="vf-k">set</span>{' '}
                        {v.setBy.length ? v.setBy.map((s) => num.get(s)).join(' ') : d?.external ? 'input' : '—'}
                      </div>
                      <div>
                        <span className="vf-k">used</span>{' '}
                        {v.usedBy.length ? v.usedBy.map((s) => num.get(s)).join(' ') : '—'}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <section className="meta-sec">
        <h2>
          Steps <span className="count">{listed.length}</span>
        </h2>
        <ol className="toc">
          {listed.map((l) => (
            <li key={l.step.id}>
              <a
                href={stepHref(pb.id, l.step.id)}
                className={`toc-a${focusStep === l.step.id ? ' is-on' : ''}`}
                onMouseEnter={() => onHoverStep(l.step.id)}
                onMouseLeave={() => onHoverStep(null)}
                onClick={(e) => {
                  e.preventDefault();
                  window.location.replace(stepHref(pb.id, l.step.id));
                }}
              >
                <span className="toc-n">{pad2(l.n)}</span>
                <span className={`toc-mark ${l.isTerminal ? `mark-end-${l.outcome}` : `mark-${l.step.impact}`}`} />
                <span className="toc-id">{l.step.id}</span>
                {l.isStart && <span className="toc-flag">start</span>}
                {l.isTerminal && <span className="toc-flag">end</span>}
              </a>
            </li>
          ))}
        </ol>
      </section>

      {(outbound.length > 0 || inbound.length > 0) && (
        <section className="meta-sec">
          <h2>Handoffs</h2>
          {outbound.map(({ s, h }, i) => (
            <a key={`o${i}`} className="ho" href={playbookHref(h.target_playbook)}>
              <span className="ho-dir">out</span>
              <span className="ho-main">
                <span className="ho-line">
                  {num.get(s.id)} <span className="dim">on_{h.on}</span> → <b>{h.target_playbook}</b>
                </span>
                {h.condition && <span className="ho-cond">{h.condition}</span>}
              </span>
            </a>
          ))}
          {inbound.map((h, i) => (
            <a key={`i${i}`} className="ho ho-in" href={playbookHref(h.from)}>
              <span className="ho-dir">in</span>
              <span className="ho-main">
                <span className="ho-line">
                  <b>{h.from}</b> <span className="dim">on_{h.handoff.on}</span>
                </span>
                {h.handoff.condition && <span className="ho-cond">{h.handoff.condition}</span>}
              </span>
            </a>
          ))}
        </section>
      )}

      {(pb.tags?.length ?? 0) > 0 && (
        <section className="meta-sec">
          <h2>Tags</h2>
          <div className="tags">
            {pb.tags!.map((t) => (
              <span key={t} className="tag">
                {t}
              </span>
            ))}
          </div>
        </section>
      )}

      {(pb.references?.length ?? 0) > 0 && (
        <section className="meta-sec">
          <h2>References</h2>
          <ul className="refs">
            {pb.references!.map((r, i) => (
              <li key={i}>
                {/* urls and advisory ids wrap only at / or -, never mid-token */}
                {r.includes('`') ? (
                  <Prose text={r} />
                ) : (
                  r.split(/(\s+)/).map((w, j) => (w.includes('/') ? <BreakPath key={j} text={w} /> : w))
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}

export function SignalText({ s }: { s: string }) {
  const i = s.lastIndexOf('.');
  return (
    <>
      <span className="sig-ns">
        {s
          .slice(0, i + 1)
          .split('.')
          .filter(Boolean)
          .map((seg, j) => (
            <span key={j}>
              {seg}.<wbr />
            </span>
          ))}
      </span>
      <span className="sig-leaf">{s.slice(i + 1)}</span>
    </>
  );
}
