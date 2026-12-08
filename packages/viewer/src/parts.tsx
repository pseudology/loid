import { isLabVerified, listSteps } from './model.ts';
import type { Impact, Playbook } from './types.ts';

export const playbookHref = (id: string): string => `#/playbook/${encodeURIComponent(id)}`;
export const stepHref = (id: string, step: string): string =>
  `#/playbook/${encodeURIComponent(id)}/${encodeURIComponent(step)}`;

const IMPACT_SHORT: Record<Impact, string> = {
  read_only: 'read_only',
  state_changing: 'state_changing',
  noisy: 'noisy',
  destructive: 'destructive',
};

export function ImpactTag({ impact }: { impact: Impact }) {
  return (
    <span className={`impact impact-tag-${impact}`} title={`impact: ${impact}`}>
      <i aria-hidden="true" />
      {IMPACT_SHORT[impact]}
    </span>
  );
}

/** Lab provenance as an inspection stamp: what proved it, where, when. */
export function ProvenanceStamp({ pb }: { pb: Playbook }) {
  const v = pb.verified_against;
  const ok = isLabVerified(pb);
  return (
    <div className={`stamp ${ok ? 'stamp-ok' : 'stamp-unverified'}`}>
      <div className="stamp-head">
        <span className="stamp-mark" aria-hidden="true">
          {ok ? '✓' : '?'}
        </span>
        <span className="stamp-kind">{v.provenance}</span>
        {v.date && <span className="stamp-date">{v.date}</span>}
      </div>
      {v.target_lab && (
        <div className="stamp-row">
          <span className="stamp-k">lab</span>
          <code className="stamp-v">{v.target_lab}</code>
        </div>
      )}
      {(v.model || v.model_version) && (
        <div className="stamp-row">
          <span className="stamp-k">model</span>
          <code className="stamp-v">{[v.model, v.model_version].filter(Boolean).join(' ')}</code>
        </div>
      )}
      {v.source && (
        <div className="stamp-row">
          <span className="stamp-k">source</span>
          <code className="stamp-v">{v.source}</code>
        </div>
      )}
      {ok ? (
        <div className="stamp-note">works on the vulnerable build, fails on the patched one</div>
      ) : (
        <div className="stamp-note">authored, not proven against a reference lab</div>
      )}
    </div>
  );
}

/** One cell per step in listing order, coloured by impact; terminals as outcome ticks. */
export function StepStrip({ pb }: { pb: Playbook }) {
  const listed = listSteps(pb);
  const label = listed
    .map((l) => (l.isTerminal ? `end:${l.outcome}` : l.step.impact))
    .join(', ');
  return (
    <span className="strip" role="img" aria-label={`${listed.length} steps: ${label}`} title={label}>
      {listed.map((l) => (
        <i
          key={l.step.id}
          className={l.isTerminal ? `strip-end end-${l.outcome}` : `strip-step mark-${l.step.impact}`}
        />
      ))}
    </span>
  );
}
