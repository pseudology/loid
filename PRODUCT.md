# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Practitioners:** AppSec engineers, red teamers and bug-bounty hunters. They use the viewer
  as a visual field manual: they see which attack surfaces the knowledge base covers, then
  read a playbook's exact, wire-level procedure (payloads, success indicators, branches, stop
  conditions).
- **Evaluators:** agent builders and security engineers judging the project from its GitHub
  page and README. They decide whether to plug loid into their own agents.

The primary *consumer* of the playbooks is an AI agent, through the MCP server. These
human-facing surfaces (the viewer, the README) exist so people can inspect, trust and extend
what the agent is given.

## Product Purpose

loid is procedural memory for offensive-security agents. A read-only MCP server gives an
agent verified, step-by-step attack playbooks, which it pulls only when what it has observed
on a target matches them. Success means an agent solves more, flails less and costs less on
targets the knowledge base covers, and that humans can audit exactly what the agent was told.

## Positioning

- **Typed decision graphs, not prose.** Each playbook is schema-validated YAML: a graph of
  steps with payloads, success indicators, consumes/captures dataflow, and pivots
  (on_success, on_failure, on_completion, cross-playbook handoffs).
- **Verified against labs.** Core playbooks are `lab_verified`: a reference lab shows the
  technique works on a vulnerable build and fails on the patched one.
- **Measured with blind evals.** The labs are written by models of other families from frozen
  specs, and every round is published, failures included.
- **Retrieval from evidence.** Responses the agent observes (a 404, a proxy header) map to
  registered signals, and those signals select playbooks.

## Operating Context

- **The viewer** (`packages/viewer`) is a local dev tool, run with `pnpm viewer`
  (http://localhost:5173). It reads the compiled `kb-bundle.json` at runtime.
  - **Level 1, the Surface Map:** target, then signal pillars, then playbooks.
  - **Level 2:** a playbook's decision procedure, at `#/playbook/<id>`.
- **Playbooks** are authored as YAML in `playbooks/`, validated by `pnpm validate`, and
  re-verified by `pnpm verify-labs`.
- **Two tiers:**
  - `core`: specific techniques (parser differentials, proxy/app disagreements, recent CVEs);
  - `textbook`: well-known techniques, opt-in and hidden by default.

## Capabilities and Constraints

- **Local and zero-telemetry (binding).** The viewer makes no network request except
  `/kb-bundle.json`: no font CDNs, analytics or remote assets. The MCP server is read-only,
  with no network calls and no writes.
- **The data is the truth (binding).** Surfaces render `kb-bundle.json` as-is.
  - No schema changes for presentation's sake.
  - Nothing is shown that the data does not contain.
  - Provenance (`lab_verified` with its lab path and date, or `authored_unverified` with its
    source) and the textbook tier stay visible.
- **Authorized testing only (binding).** Nothing should read as tooling for unauthorized use.
- **Terminology:** playbook, step, pivot (on_success / on_failure / on_completion), handoff,
  signal, pillar, core, textbook, lab_verified, impact (read_only / state_changing / noisy /
  destructive), consumes/captures.
- **Scale:** 21 playbooks today (14 core, 7 textbook), 9 pillars, 36 signals. Expected to
  grow to 40–100+ playbooks.
- **Stack:** Vite + React 19 + TypeScript (pnpm monorepo, Node 22+).
- **Name:** loid (renamed from Grimoire on 2026-12-08). Published to npm as `loid-mcp`
  (0.1.0 and 0.1.1, 2026-12-08); the repo is github.com/pseudology/loid, public.
- **Undecided:** whether a light theme is wanted.

## Brand Commitments

- The name is written lowercase, **loid**, in a monospace wordmark. There is no logo.
- MIT licensed.

## Evidence on Hand

- **Benchmark:** `packages/eval/RESULTS.md` holds every eval round. The frozen v0.1 summary is
  in `README.md`: bare 5/25 vs loid 25/25 across three blind labs and two models, with
  caveats.
- **Lab provenance:** `packages/eval/labs-blind/*/PROVENANCE.md` and
  `packages/eval/BLIND_LAB_PROTOCOL.md`.
- **Not to be invented:** no customers, testimonials, press, users or adoption numbers exist,
  and none may be implied.

## Product Principles

1. **Signal over decoration.** Every visual element encodes something real (outcome, impact,
   provenance, tier); nothing ornamental.
2. **Trust is shown, not claimed.** Verification status, sources and caveats are always one
   glance away.
3. **Built for scanning under pressure.** A practitioner mid-engagement must find the next step,
   the exact payload and the stop condition fast.
4. **Honest about limits.** Unverified and textbook material is clearly marked as such.
5. **Scales with the knowledge base.** Layouts must stay legible at 100+ playbooks.

## Accessibility & Inclusion

Sensible defaults: keyboard-reachable controls, visible focus, WCAG AA contrast, and respect
for `prefers-reduced-motion`. There is no formal audit standard.
