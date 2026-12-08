// Minimal structural mirror of @grimoire/schema for the dev viewer.
// (Kept local so the viewer carries no zod/schema runtime dependency.)

export type Impact = 'read_only' | 'state_changing' | 'noisy' | 'destructive';
export type Confidence = 'high' | 'medium' | 'low';
export type ProvenanceKind = 'lab_verified' | 'authored_unverified';

export interface Capture {
  name: string;
  from?: string;
  description?: string;
}

export interface HttpIndicator {
  kind: 'http';
  status?: number;
  match?: string;
  confidence: Confidence;
  note?: string;
}

export interface OastIndicator {
  kind: 'oast';
  channel: 'dns' | 'http';
  canary_var: string;
  correlation_id?: string;
  timeout_ms?: number;
  confidence: Confidence;
  note?: string;
}

export interface TimingIndicator {
  kind: 'timing';
  threshold_ms: number;
  confidence: Confidence;
  note?: string;
}

export interface CliIndicator {
  kind: 'cli';
  match: string;
  confidence: Confidence;
  note?: string;
}

export interface AgentTraceIndicator {
  kind: 'agent_trace';
  observation: string;
  model?: string;
  confidence: Confidence;
  note?: string;
}

export type SuccessIndicator =
  | HttpIndicator
  | OastIndicator
  | TimingIndicator
  | CliIndicator
  | AgentTraceIndicator;

export interface Handoff {
  on: 'success' | 'failure' | 'completion';
  target_playbook: string;
  condition?: string;
  pass_vars?: Record<string, string>;
}

export interface Pivots {
  on_success?: string[];
  on_failure?: string[];
  on_completion?: string[];
  handoffs?: Handoff[];
}

export interface Step {
  id: string;
  intent: string;
  impact: Impact;
  payloads?: string[];
  injection_risk?: boolean;
  consumes?: string[];
  captures?: Capture[];
  success_indicators?: SuccessIndicator[];
  condition?: string;
  session?: { opens?: string; continues?: string };
  pivots?: Pivots;
  notes?: string;
}

export interface Variable {
  name: string;
  type?: string;
  external?: boolean;
  constant?: boolean;
  description?: string;
}

export interface Provenance {
  provenance: ProvenanceKind | string;
  target_lab?: string;
  model?: string;
  model_version?: string;
  date?: string;
  source?: string;
}

export interface Playbook {
  schema_version: string;
  id: string;
  title: string;
  summary: string;
  category: string;
  tags?: string[];
  target: { kind: string; base_url_var?: string; provider?: string; notes?: string; [k: string]: unknown };
  surface?: { required_signals?: string[]; description?: string };
  variables?: Variable[];
  workflow_start?: string;
  steps: Step[];
  verified_against: Provenance;
  references?: string[];
}

export interface KbBundle {
  schema_version: string;
  generated_at: string;
  count: number;
  playbooks: Playbook[];
}
