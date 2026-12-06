import { z } from 'zod';

/**
 * Offensive-KB playbook schema — v1, DELIBERATELY LOOSE.
 *
 * Design stance (see repo review):
 *   - CACAO steals: per-step dataflow (`consumes`/`captures`), discriminated `target.kind`
 *     union, typed+scoped variables (`external`/`constant`), on_completion XOR on_success/on_failure.
 *   - AttackMate steals: capture-mapping, restricted `condition` strings, sessions.
 *   - Our net-new: `surface`, `success_indicators` discriminated union + confidence, the
 *     OAST canary lifecycle, 2-tier `verified_against` provenance, namespaced `signals`.
 *
 * "Loose" means: minimal required fields, lots optional, extensible string vocabularies
 * (signals are namespaced strings, not a sealed enum) so real playbooks reveal structural
 * gaps instead of failing validation prematurely. We tighten in the W2 hardening pass.
 */

export const SCHEMA_VERSION = '1.1.0';
/** schema versions this compiler accepts; anything else fails validation */
export const SUPPORTED_SCHEMA_VERSIONS: readonly string[] = [SCHEMA_VERSION];

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** kebab-case identifier, e.g. `jwt-alg-none`, `s1`, `forge-token`. */
const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be a kebab-case slug');

/**
 * Namespaced observation signal, dotted lowercase:
 *   `http.header.server`, `response.timing.delta_ms`, `jwt.header.alg_none_accepted`.
 * Intentionally an open string (with shape enforcement) so the taxonomy can grow
 * without a schema PR per new playbook.
 */
const signal = z
  .string()
  .regex(
    /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/,
    'must be a namespaced signal like `group.subgroup.detail`',
  );

export const ImpactEnum = z.enum([
  'read_only',
  'state_changing',
  'noisy',
  'destructive',
]);

export const ConfidenceEnum = z.enum(['high', 'medium', 'low']);

export const ProvenanceEnum = z.enum(['lab_verified', 'authored_unverified']);

/** CACAO-derived variable type vocabulary; `string` is the generic fallback. */
export const VariableTypeEnum = z.enum([
  'string',
  'uri',
  'ipv4',
  'ipv6',
  'integer',
  'token',
  'sha256',
  'hexstring',
  'dictionary',
  'canary',
]);

// ---------------------------------------------------------------------------
// Variables (CACAO: typed + external/constant)
// ---------------------------------------------------------------------------

export const VariableSchema = z.object({
  name: z.string(),
  type: VariableTypeEnum.default('string'),
  /** true => value is injected by the caller (e.g. `TARGET_URL`, `LHOST`). */
  external: z.boolean().default(false),
  /** true => MUST NOT be reassigned during a run. */
  constant: z.boolean().default(false),
  description: z.string().optional(),
});

// ---------------------------------------------------------------------------
// Success indicators (our net-new): discriminated union on `kind` + confidence
// ---------------------------------------------------------------------------

const HttpIndicator = z.object({
  kind: z.literal('http'),
  status: z.number().int().optional(),
  /** regex / description of a body or header match that proves success. */
  match: z.string().optional(),
  confidence: ConfidenceEnum,
  note: z.string().optional(),
});

const OastIndicator = z.object({
  kind: z.literal('oast'),
  channel: z.enum(['dns', 'http']),
  /** variable holding the per-run canary (subdomain/URL) injected into the target. */
  canary_var: z.string(),
  /** binds the injected canary to the expected out-of-band callback. */
  correlation_id: z.string().optional(),
  /** how long to wait for the async callback before giving up. */
  timeout_ms: z.number().int().positive().default(60000),
  confidence: ConfidenceEnum,
  note: z.string().optional(),
});

const TimingIndicator = z.object({
  kind: z.literal('timing'),
  threshold_ms: z.number().int().positive(),
  confidence: ConfidenceEnum,
  note: z.string().optional(),
});

const CliIndicator = z.object({
  kind: z.literal('cli'),
  match: z.string(),
  confidence: ConfidenceEnum,
  note: z.string().optional(),
});

const AgentTraceIndicator = z.object({
  kind: z.literal('agent_trace'),
  observation: z.string(),
  /** model-version-dependent — pin it where known. */
  model: z.string().optional(),
  confidence: ConfidenceEnum,
  note: z.string().optional(),
});

export const SuccessIndicatorSchema = z.discriminatedUnion('kind', [
  HttpIndicator,
  OastIndicator,
  TimingIndicator,
  CliIndicator,
  AgentTraceIndicator,
]);

// ---------------------------------------------------------------------------
// Dataflow + control flow
// ---------------------------------------------------------------------------

/** A value a step produces and binds to a named variable (CACAO out_args + AttackMate output:). */
export const CaptureSchema = z.object({
  name: z.string(),
  /** where the value comes from: an indicator kind, a body path, a header, etc. */
  from: z.string().optional(),
  description: z.string().optional(),
});

/**
 * A cross-playbook handoff: on a given outcome, continue in ANOTHER playbook.
 * Kept as a structured sibling of the local step-id arrays (not union-typed into
 * them) so local control flow and cross-graph handoffs stay distinct.
 * `pass_vars` maps a source variable name -> a target variable name; the target
 * MUST be declared `external: true` in the destination (enforced at compile time).
 */
export const HandoffSchema = z.object({
  on: z.enum(['success', 'failure', 'completion']),
  target_playbook: slug,
  condition: z.string().optional(),
  pass_vars: z.record(z.string(), z.string()).optional(),
});

/**
 * Control-flow edges. `on_success`/`on_failure`/`on_completion` target LOCAL step
 * ids; `handoffs` target other playbooks.
 * Precedence: a handoff on an outcome runs AFTER the local branch for that same outcome
 * has finished (reached a terminal step, one with no pivots, which records this
 * playbook's verdict). With no local branch for that outcome, hand off directly.
 * CACAO invariant: `on_completion` is mutually exclusive with `on_success`/`on_failure`.
 */
export const PivotsSchema = z
  .object({
    on_success: z.array(slug).optional(),
    on_failure: z.array(slug).optional(),
    on_completion: z.array(slug).optional(),
    handoffs: z.array(HandoffSchema).optional(),
  })
  .refine((p) => !(p.on_completion && (p.on_success || p.on_failure)), {
    message:
      'on_completion is mutually exclusive with on_success/on_failure (CACAO rule)',
  });

/** AttackMate-style stateful session reuse across steps (e.g. authenticated OAuth flow). */
export const SessionSchema = z.object({
  opens: z.string().optional(),
  continues: z.string().optional(),
});

export const StepSchema = z.object({
  id: slug,
  intent: z.string(),
  /** per-step, not playbook-level: recon is read_only; the exploit may be destructive. */
  impact: ImpactEnum,
  payloads: z.array(z.string()).optional(),
  /**
   * true => payload is a prompt-injection / self-poisoning hazard. Stored PLAINTEXT in
   * YAML (so PRs stay auditable); the MCP server decides to base64/fence it on egress.
   */
  injection_risk: z.boolean().default(false),
  /** variable names this step reads (CACAO in_args). */
  consumes: z.array(z.string()).optional(),
  /** variables this step produces for later steps (CACAO out_args). */
  captures: z.array(CaptureSchema).optional(),
  success_indicators: z.array(SuccessIndicatorSchema).optional(),
  /** restricted expression, e.g. `$status == 500` — stored raw in v1, not yet parsed. */
  condition: z.string().optional(),
  session: SessionSchema.optional(),
  pivots: PivotsSchema.optional(),
  notes: z.string().optional(),
});

// ---------------------------------------------------------------------------
// Target (CACAO discriminated target-type-ov, trimmed + our MCP/cloud/agent kinds)
// ---------------------------------------------------------------------------

const WebTarget = z.object({
  kind: z.literal('web'),
  base_url_var: z.string().default('TARGET_URL'),
  notes: z.string().optional(),
});
const ApiTarget = z.object({
  kind: z.literal('api'),
  base_url_var: z.string().default('TARGET_URL'),
  notes: z.string().optional(),
});
const CloudTarget = z.object({
  kind: z.literal('cloud_principal'),
  provider: z.enum(['aws', 'gcp', 'azure']).optional(),
  notes: z.string().optional(),
});
const McpTarget = z.object({
  kind: z.literal('mcp_server'),
  notes: z.string().optional(),
});
const AgentTarget = z.object({
  kind: z.literal('agent'),
  notes: z.string().optional(),
});

export const TargetSchema = z.discriminatedUnion('kind', [
  WebTarget,
  ApiTarget,
  CloudTarget,
  McpTarget,
  AgentTarget,
]);

// ---------------------------------------------------------------------------
// Provenance (2-tier) + surface
// ---------------------------------------------------------------------------

export const ProvenanceSchema = z.object({
  provenance: ProvenanceEnum,
  /** lab/target the playbook was verified against. Required (with `date`) for lab_verified. */
  target_lab: z.string().optional(),
  /** for AI/MCP plays — provenance rots without a pinned model + version. */
  model: z.string().optional(),
  model_version: z.string().optional(),
  /** ISO-8601 date of verification/authoring. */
  date: z.string().optional(),
  /** source reference (URL) — expected for authored_unverified. */
  source: z.string().optional(),
});

export const SurfaceSchema = z.object({
  /** signals that must be observed on the target for this playbook to apply. */
  required_signals: z.array(signal).optional(),
  description: z.string().optional(),
});

// ---------------------------------------------------------------------------
// Playbook (top level)
// ---------------------------------------------------------------------------

export const PlaybookSchema = z
  .object({
    schema_version: z.string(),
    id: slug,
    title: z.string(),
    summary: z.string(),
    category: z.string(),
    tags: z.array(z.string()).optional(),
    target: TargetSchema,
    surface: SurfaceSchema.optional(),
    variables: z.array(VariableSchema).optional(),
    /** first step id; defaults to steps[0] when omitted. */
    workflow_start: slug.optional(),
    steps: z.array(StepSchema).min(1),
    verified_against: ProvenanceSchema,
    references: z.array(z.string()).optional(),
  })
  .superRefine((pb, ctx) => {
    const ids = new Set(pb.steps.map((s) => s.id));

    // duplicate step ids
    if (ids.size !== pb.steps.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'duplicate step id(s) within playbook',
        path: ['steps'],
      });
    }

    // workflow_start must point at a real step
    if (pb.workflow_start && !ids.has(pb.workflow_start)) {
      ctx.addIssue({
        code: 'custom',
        message: `workflow_start '${pb.workflow_start}' is not a step id`,
        path: ['workflow_start'],
      });
    }

    // --- strict checks (fail validation; previously unchecked or warn-only) ---
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: 'custom', message, path });

    if (!SUPPORTED_SCHEMA_VERSIONS.includes(pb.schema_version)) {
      issue(
        `unsupported schema_version '${pb.schema_version}' (supported: ${SUPPORTED_SCHEMA_VERSIONS.join(', ')})`,
        ['schema_version'],
      );
    }

    const vars = new Map<string, z.infer<typeof VariableSchema>>();
    (pb.variables ?? []).forEach((v, i) => {
      if (vars.has(v.name)) issue(`duplicate variable '${v.name}'`, ['variables', i, 'name']);
      vars.set(v.name, v);
    });

    if (pb.target.kind === 'web' || pb.target.kind === 'api') {
      const name = pb.target.base_url_var;
      const v = vars.get(name);
      if (!v) issue(`base_url_var '${name}' is not a declared variable`, ['target', 'base_url_var']);
      else if (!v.external || v.type !== 'uri') {
        issue(`base_url_var '${name}' must be declared external: true with type uri`, ['target', 'base_url_var']);
      }
    }

    pb.steps.forEach((s, i) => {
      (s.consumes ?? []).forEach((name, j) => {
        if (!vars.has(name)) issue(`step '${s.id}' consumes undeclared variable '${name}'`, ['steps', i, 'consumes', j]);
      });
      (s.captures ?? []).forEach((c, j) => {
        const v = vars.get(c.name);
        if (!v) issue(`step '${s.id}' captures into undeclared variable '${c.name}'`, ['steps', i, 'captures', j]);
        else if (v.constant) issue(`step '${s.id}' captures into constant variable '${c.name}'`, ['steps', i, 'captures', j]);
      });
      (s.success_indicators ?? []).forEach((ind, j) => {
        if (ind.kind !== 'oast') return;
        for (const ref of [ind.canary_var, ind.correlation_id]) {
          if (ref !== undefined && !vars.has(ref)) {
            issue(`step '${s.id}' oast indicator references undeclared variable '${ref}'`, ['steps', i, 'success_indicators', j]);
          }
        }
      });
    });

    if (pb.verified_against.provenance === 'lab_verified') {
      for (const field of ['target_lab', 'date'] as const) {
        if (!pb.verified_against[field]?.trim()) {
          issue(`lab_verified requires verified_against.${field} (the lab and when it was verified)`, ['verified_against', field]);
        }
      }
    }

    // every pivot must reference a real step
    pb.steps.forEach((s, i) => {
      const refs = [
        ...(s.pivots?.on_success ?? []),
        ...(s.pivots?.on_failure ?? []),
        ...(s.pivots?.on_completion ?? []),
      ];
      for (const r of refs) {
        if (!ids.has(r)) {
          ctx.addIssue({
            code: 'custom',
            message: `step '${s.id}' pivots to unknown step '${r}'`,
            path: ['steps', i, 'pivots'],
          });
        }
      }
    });
  });

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type Playbook = z.infer<typeof PlaybookSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Handoff = z.infer<typeof HandoffSchema>;
export type SuccessIndicator = z.infer<typeof SuccessIndicatorSchema>;
export type Variable = z.infer<typeof VariableSchema>;
export type Target = z.infer<typeof TargetSchema>;
export type Capture = z.infer<typeof CaptureSchema>;

/** Shape of the compiled artifact written to `kb-bundle.json`. */
export interface KbBundle {
  schema_version: string;
  generated_at: string;
  count: number;
  playbooks: Playbook[];
  /** passive fingerprint rules (fingerprints.yaml), validated against signals.yaml */
  fingerprints?: FingerprintRule[];
}

export * from './fingerprint.ts';
import type { FingerprintRule } from './fingerprint.ts';
