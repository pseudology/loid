/**
 * Canonical signal registry (signals.yaml): schema, self-consistency checks, and
 * playbook signal validation with actionable suggestions.
 */
import { z } from 'zod';
import type { Playbook } from './index.ts';

const namespaceKey = z
  .string()
  .regex(/^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/, 'namespace keys are dotted lowercase segments');

const signalKey = z
  .string()
  .regex(/^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/, 'signal keys need at least two dotted segments');

export const RegistrySchema = z.object({
  registry_version: z.number().int().positive(),
  /** namespace -> description. Root namespaces MUST be declared here. */
  namespaces: z.record(namespaceKey, z.string().min(1)),
  /** leaf signal -> description of the observable fact. */
  signals: z.record(signalKey, z.string().min(1)),
});

export type Registry = z.infer<typeof RegistrySchema>;

const rootOf = (s: string): string => s.split('.')[0] ?? s;

/** Classic Levenshtein distance (small inputs; O(n*m) is fine). */
export function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0] ?? 0;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j] ?? 0;
      prev[j] = Math.min(
        up + 1,
        (prev[j - 1] ?? 0) + 1,
        diag + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diag = up;
    }
  }
  return prev[b.length] ?? 0;
}

/** Registry self-consistency: declared roots, leaf/namespace exclusivity. */
export function checkRegistry(reg: Registry): string[] {
  const errors: string[] = [];
  const namespaces = Object.keys(reg.namespaces);
  const leaves = Object.keys(reg.signals);

  for (const ns of namespaces) {
    if (!reg.namespaces[rootOf(ns)]) {
      errors.push(`namespace '${ns}': its root '${rootOf(ns)}' is not declared`);
    }
    if (reg.signals[ns] !== undefined) {
      errors.push(`'${ns}' is declared as both a namespace and a signal`);
    }
  }

  for (const leaf of leaves) {
    if (!reg.namespaces[rootOf(leaf)]) {
      errors.push(
        `signal '${leaf}': root namespace '${rootOf(leaf)}' is not declared under namespaces:`,
      );
    }
    const child = leaves.find((other) => other.startsWith(`${leaf}.`));
    if (child) {
      errors.push(`signal '${leaf}' is also a prefix of '${child}' — a leaf cannot be a namespace`);
    }
  }
  return errors;
}

/**
 * Why a signal is unregistered. Only `new_leaf` is safe to add to signals.yaml as-is;
 * the others are authoring mistakes (or, for `unknown_root`, need a review decision).
 */
export type IssueKind = 'namespace_as_leaf' | 'typo' | 'unknown_root' | 'new_leaf';

/** Explain why `signal` is not registered and what the author probably meant. */
export function suggest(signal: string, reg: Registry): { kind: IssueKind; message: string } {
  const leaves = Object.keys(reg.signals);
  const roots = Object.keys(reg.namespaces).filter((n) => !n.includes('.'));

  // used a namespace where a leaf is required
  const children = leaves.filter((l) => l.startsWith(`${signal}.`));
  if (children.length) {
    return {
      kind: 'namespace_as_leaf',
      message: `'${signal}' is a namespace, not a leaf — use one of: ${children.join(', ')}`,
    };
  }

  // close typo of an existing leaf
  const limit = Math.max(2, Math.floor(signal.length * 0.15));
  const close = leaves
    .map((l) => ({ l, d: levenshtein(signal, l) }))
    .filter((x) => x.d <= limit)
    .sort((a, b) => a.d - b.d)
    .slice(0, 2)
    .map((x) => `'${x.l}'`);
  if (close.length) return { kind: 'typo', message: `did you mean ${close.join(' or ')}?` };

  // unknown root namespace (new roots need review, never auto-register)
  if (!roots.includes(rootOf(signal))) {
    return {
      kind: 'unknown_root',
      message: `unknown root namespace '${rootOf(signal)}' — declared roots: ${roots.sort().join(', ')}`,
    };
  }

  // new leaf under a known namespace: show the siblings for consistency
  const parts = signal.split('.');
  for (let i = parts.length - 1; i >= 1; i--) {
    const prefix = parts.slice(0, i).join('.');
    const kids = leaves.filter((l) => l.startsWith(`${prefix}.`));
    if (kids.length) {
      const shown = kids.slice(0, 8).map((k) => k.slice(prefix.length + 1));
      return {
        kind: 'new_leaf',
        message: `not registered; '${prefix}.*' currently has: ${shown.join(', ')}${kids.length > 8 ? ', …' : ''}`,
      };
    }
  }
  return { kind: 'new_leaf', message: `not registered (root '${rootOf(signal)}' has no leaves yet)` };
}

export interface SignalIssue {
  playbook: string;
  signal: string;
  kind: IssueKind;
  message: string;
}

export interface SignalCheck {
  issues: SignalIssue[];
  /** distinct unregistered signals that look like genuine new leaves (safe for the snippet) */
  unknown: string[];
  /** registered leaves no playbook uses yet (informational) */
  unused: string[];
  used: number;
}

export function checkPlaybookSignals(reg: Registry, playbooks: Playbook[]): SignalCheck {
  const issues: SignalIssue[] = [];
  const unknown = new Set<string>();
  const used = new Set<string>();

  for (const pb of playbooks) {
    for (const s of pb.surface?.required_signals ?? []) {
      if (reg.signals[s] !== undefined) {
        used.add(s);
        continue;
      }
      const { kind, message } = suggest(s, reg);
      if (kind === 'new_leaf') unknown.add(s);
      issues.push({ playbook: pb.id, signal: s, kind, message });
    }
  }

  return {
    issues,
    unknown: [...unknown].sort(),
    unused: Object.keys(reg.signals).filter((s) => !used.has(s)).sort(),
    used: used.size,
  };
}
