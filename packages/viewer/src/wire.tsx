// Light syntax for the playbook text: payload lines get request-ish highlighting ({{vars}},
// methods, header names, alternation separators, trailing comments); prose gets `code` and {{vars}}.
import { useState, type ReactNode } from 'react';
import type { SuccessIndicator } from './types.ts';
import { CheckIcon, CopyIcon } from './icons.tsx';

const METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|QUERY|PUBLISH)\b/;
const LABEL = /^([A-Za-z][^:{}"[\]=]{0,48}?:)(\s{2,})/;
const COMMENT = /(\s{2,})(\([\s\S]*\))\s*$/;
const INLINE =
  /(\{\{[A-Za-z0-9_]+\}\})|((?<=\s)[A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*:(?=\s))|(\s{2,}[|;]\s{2,})|(\bexpect:)|(\b(?:CVE-\d{4}-\d+|GHSA(?:-[a-z0-9]{4}){3})\b)/g;

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const k = `${keyBase}-${i++}`;
    if (m[1]) out.push(<Var key={k} name={m[1].slice(2, -2)} />);
    else if (m[2]) out.push(<span key={k} className="w-hdr">{m[2]}</span>);
    else if (m[3]) out.push(<span key={k} className="w-alt">{m[3]}</span>);
    else if (m[4]) out.push(<span key={k} className="w-expect">{m[4]}</span>);
    else if (m[5]) out.push(<span key={k} className="w-ref">{m[5]}</span>);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Var({ name }: { name: string }) {
  return (
    <span className="w-var" data-var={name}>
      <span className="w-brace">{'{{'}</span>
      {name}
      <span className="w-brace">{'}}'}</span>
    </span>
  );
}

export function WireLine({ text }: { text: string }) {
  let rest = text.trim();
  const parts: ReactNode[] = [];

  const label = LABEL.exec(rest);
  if (label && !METHOD.test(rest)) {
    parts.push(
      <span key="label" className="w-label">
        {label[1]}
      </span>,
      label[2],
    );
    rest = rest.slice(label[0].length);
  }
  let comment: string | null = null;
  const c = COMMENT.exec(rest);
  if (c && c.index !== undefined && c.index > 0) {
    comment = c[2]!;
    rest = rest.slice(0, c.index);
  }
  const method = METHOD.exec(rest);
  if (method) {
    parts.push(
      <span key="m" className="w-method">
        {method[1]}
      </span>,
    );
    rest = rest.slice(method[1]!.length);
  }
  parts.push(...inline(rest, 'i'));
  if (comment) {
    parts.push('   ', <span key="c" className="w-comment">{comment}</span>);
  }
  return <>{parts}</>;
}

/** Prose with `code` spans and {{vars}}. */
export function Prose({ text }: { text: string }) {
  const out: ReactNode[] = [];
  text
    .trim()
    .split(/(`[^`]+`)/)
    .forEach((seg, i) => {
      if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
        out.push(<code key={i}>{seg.slice(1, -1)}</code>);
      } else {
        const bits = seg.split(/(\{\{[A-Za-z0-9_]+\}\})/);
        bits.forEach((b, j) =>
          out.push(/^\{\{.*\}\}$/.test(b) ? <Var key={`${i}-${j}`} name={b.slice(2, -2)} /> : b),
        );
      }
    });
  return <>{out}</>;
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="copy-btn"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1100);
        });
      }}
    >
      {done ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
    </button>
  );
}

function Confidence({ level }: { level: SuccessIndicator['confidence'] }) {
  const n = level === 'high' ? 3 : level === 'medium' ? 2 : 1;
  return (
    <span className={`conf conf-${level}`} title={`confidence: ${level}`}>
      <span className="conf-bars" aria-hidden="true">
        {[1, 2, 3].map((i) => (
          <i key={i} className={i <= n ? 'on' : ''} />
        ))}
      </span>
      {level}
    </span>
  );
}

const ms = (v: number) => (v >= 1000 && v % 1000 === 0 ? `${v / 1000}s` : `${v}ms`);

export function Indicator({ si }: { si: SuccessIndicator }) {
  let kind: string;
  let body: ReactNode;
  switch (si.kind) {
    case 'http':
      kind = 'HTTP';
      body = (
        <>
          {si.status !== undefined && <span className="ind-status">{si.status}</span>}
          {si.match && <span className="ind-match">{si.match}</span>}
        </>
      );
      break;
    case 'oast':
      kind = `OAST·${si.channel.toUpperCase()}`;
      body = (
        <span className="ind-match">
          callback to <Var name={si.canary_var} />
          {si.correlation_id && (
            <>
              {' '}
              correlated by <code>{si.correlation_id}</code>
            </>
          )}
          {si.timeout_ms !== undefined && <span className="ind-dim"> within {ms(si.timeout_ms)}</span>}
        </span>
      );
      break;
    case 'timing':
      kind = 'TIMING';
      body = <span className="ind-match">response ≥ {ms(si.threshold_ms)}</span>;
      break;
    case 'cli':
      kind = 'CLI';
      body = (
        <span className="ind-match">
          output matches <code>/{si.match}/</code>
        </span>
      );
      break;
    case 'agent_trace':
      kind = 'TRACE';
      body = (
        <span className="ind-match">
          {si.observation}
          {si.model && <span className="ind-dim"> ({si.model})</span>}
        </span>
      );
      break;
  }
  return (
    <div className="ind">
      <span className={`ind-kind ind-${si.kind}`}>{kind}</span>
      <span className="ind-body">{body}</span>
      <Confidence level={si.confidence} />
    </div>
  );
}
