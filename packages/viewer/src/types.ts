// Minimal structural mirror of @grimoire/schema for the dev viewer.
// (Kept local so the viewer carries no zod/schema runtime dependency.)

export type Impact = 'read_only' | 'state_changing' | 'noisy' | 'destructive';
export type Confidence = 'high' | 'medium' | 'low';

export interface Capture {
  name: string;
  from?: string;
  description?: string;
}

export interface SuccessIndicator {
  kind: 'http' | 'oast' | 'timing' | 'cli' | 'agent_trace';
  confidence: Confidence;
  [k: string]: unknown;
}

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

export interface Playbook {
  schema_version: string;
  id: string;
  title: string;
  summary: string;
  category: string;
  tags?: string[];
  target: { kind: string; [k: string]: unknown };
  surface?: { required_signals?: string[]; description?: string };
  variables?: Array<{ name: string; type?: string; external?: boolean }>;
  workflow_start?: string;
  steps: Step[];
  verified_against: { provenance: string; [k: string]: unknown };
  references?: string[];
}

export interface KbBundle {
  schema_version: string;
  generated_at: string;
  count: number;
  playbooks: Playbook[];
}
