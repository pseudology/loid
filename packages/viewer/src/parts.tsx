import { useState } from 'react';
import { Gutter, compactLaneWidth, type Arc } from './Gutter.tsx';
import { CheckIcon } from './icons.tsx';
import { isLabVerified, isTextbook, listSteps } from './model.ts';
import type { Impact, Playbook } from './types.ts';

export const playbookHref = (id: string): string => `#/playbook/${encodeURIComponent(id)}`;
export const stepHref = (id: string, step: string): string =>
  `#/playbook/${encodeURIComponent(id)}/${encodeURIComponent(step)}`;

export function ImpactTag({ impact }: { impact: Impact }) {
  return (
    <span className={`itag itag-${impact}`} title={`impact: ${impact}`}>
      <i aria-hidden="true" />
      {impact}
    </span>
  );
}

/** One-line proof: what the bundle says about verification, nothing more. */
export function Proof({ pb, short }: { pb: Playbook; short?: boolean }) {
  const v = pb.verified_against;
  if (isTextbook(pb) && !isLabVerified(pb)) return <span className="proof proof-tb">textbook</span>;
  if (isLabVerified(pb)) {
    return (
      <span className="proof proof-ok" title={`lab_verified ${v.date ?? ''}${v.target_lab ? ` · ${v.target_lab}` : ''}`}>
        {short ? `lab ${v.date?.slice(5) ?? ''}` : `lab_verified ${v.date ?? ''}`}
        {isTextbook(pb) && <span className="proof-tbtag"> · textbook</span>}
      </span>
    );
  }
  return (
    <span className={`proof proof-un${isTextbook(pb) ? ' proof-tb' : ''}`} title={`${v.provenance} ${v.date ?? ''}`}>
      {isTextbook(pb) ? 'textbook' : short ? 'unverified' : `${v.provenance} ${v.date ?? ''}`}
    </span>
  );
}

/** Lab provenance in full: what proved it, where, when. */
export function ProvenanceStamp({ pb }: { pb: Playbook }) {
  const v = pb.verified_against;
  const ok = isLabVerified(pb);
  return (
    <div className={`stamp ${ok ? 'stamp-ok' : 'stamp-un'}`}>
      <div className="stamp-head">
        <span className="stamp-mark" aria-hidden="true">
          {ok ? <CheckIcon size={12} /> : <span className="stamp-q" />}
        </span>
        <span className="stamp-kind">{v.provenance}</span>
        {v.date && <span className="stamp-date">{v.date}</span>}
      </div>
      <dl className="stamp-rows">
        {v.target_lab && (
          <div>
            <dt>lab</dt>
            <dd>
              <code>
                <BreakPath text={v.target_lab} />
              </code>
            </dd>
          </div>
        )}
        {(v.model || v.model_version) && (
          <div>
            <dt>model</dt>
            <dd>
              <code>{[v.model, v.model_version].filter(Boolean).join(' ')}</code>
            </dd>
          </div>
        )}
        {v.source && (
          <div>
            <dt>source</dt>
            <dd>
              <code>
                <BreakPath text={v.source} />
              </code>
            </dd>
          </div>
        )}
      </dl>
      <p className="stamp-note">
        {ok ? 'Works on the vulnerable build, fails on the patched one.' : 'Authored, not proven against a reference lab.'}
      </p>
    </div>
  );
}

/** One dot per step in listing order, shaded by impact on a single depth ramp; terminals as rings. */
export function StepStrip({ pb, large }: { pb: Playbook; large?: boolean }) {
  const listed = listSteps(pb);
  const label = listed.map((l) => (l.isTerminal ? `end ${l.outcome}` : l.step.impact)).join(', ');
  return (
    <span
      className={`strip${large ? ' strip-lg' : ''}`}
      role="img"
      aria-label={`${listed.length} steps: ${label}`}
      title={label}
    >
      {listed.map((l) => (
        <i key={l.step.id} className={l.isTerminal ? `s-end end-${l.outcome}` : `s-step d-${l.step.impact}`} />
      ))}
    </span>
  );
}

/** A path that wraps only after "/" (never inside a file name). */
export function BreakPath({ text }: { text: string }) {
  const parts = text.split('/');
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {p}
          {i < parts.length - 1 && (
            <>
              /<wbr />
            </>
          )}
        </span>
      ))}
    </>
  );
}

/** The decision path in miniature: steps in listing order, pivots drawn as curves in the gutter. */
export function StepPath({ pb }: { pb: Playbook }) {
  const listed = listSteps(pb);
  const ids = new Set(listed.map((l) => l.step.id));
  const arcs: Arc[] = listed.flatMap((l) =>
    l.branches
      .filter((b) => ids.has(b.to))
      .map((b) => ({
        id: `${b.from}:${b.kind}:${b.to}`,
        src: `ms:${b.from}`,
        dst: `md:${b.to}`,
        kind: b.kind,
        bus: b.kind,
        touches: [b.from, b.to],
      })),
  );
  const [lanes, setLanes] = useState(1);
  return (
    <ol className="spath" style={{ marginLeft: compactLaneWidth(lanes) }} aria-label={`${listed.length} steps`}>
      <Gutter arcs={arcs} side="left" focus={null} deps={[pb.id]} onLanes={setLanes} compact />
      {listed.map((l) => (
        <li key={l.step.id} className="spath-li">
          <a href={stepHref(pb.id, l.step.id)} className="spath-a">
            <span
              className={l.isTerminal ? `spath-dot s-end end-${l.outcome}` : `spath-dot s-step d-${l.step.impact}`}
              data-anchor={`md:${l.step.id}`}
            />
            <span className="spath-id" data-anchor={`ms:${l.step.id}`}>
              {l.step.id}
            </span>
            {l.isTerminal && <span className={`spath-end end-${l.outcome}`}>end</span>}
          </a>
        </li>
      ))}
    </ol>
  );
}
