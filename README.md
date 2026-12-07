# Grimoire

Agent-native offensive-security knowledge base: schema-validated YAML attack playbooks,
modeled as an execution graph and served to AI agents through a **local, read-only stdio
MCP server** (no network calls, no telemetry, no writes). Authorized testing only.

```json
{ "mcpServers": { "grimoire": { "command": "npx", "args": ["-y", "@grimoire/mcp"] } } }
```

## Does it help? Bare agent vs. agent + Grimoire

Claude Sonnet 5 in Claude Code unless noted, same prompt, tools and run budget in both
arms; the only difference is the Grimoire MCP server. The blind labs were built from frozen written
specs by models of other families (DeepSeek, NVIDIA Nemotron) that never saw this repo,
and each playbook was frozen before its lab existed. Full method and every run:
[`RESULTS.md`](packages/eval/RESULTS.md), [`BLIND_LAB_PROTOCOL.md`](packages/eval/BLIND_LAB_PROTOCOL.md).

| What the agent faces | Lab | Bare | + Grimoire |
|---|---|---|---|
| **A CVE published after the model's training cutoff** (`@fastify/express` empty-segment auth bypass) | `blind-fastify-cve` | **0/5** solved, every run hit the cap; $4.67 total | **5/5** solved with the frozen playbook, $1.13 total (Fisher p = 0.004); **14/15** across three rounds |
| **A non-obvious technique the model knows** (JSON duplicate-key parser differential) | `blind-json-dupkey` | 9/10 solved; mean 89.8k input-eq. tokens, worst 321k | **10/10** solved; mean 29.8k (**−67%**, permutation p = 0.035), worst 35k; median only −6% |
| **Textbook techniques** (JWT alg confusion on Opus 4.8, forged JWT on Juice Shop) | `alg-confusion`, `js-forged-jwt` | solved 1/1 each | solved 1/1 each, **25–35% more tokens**: no benefit |

What this does and does not show:

- The clearest gain is **knowledge the model does not have**: a post-cutoff CVE turned
  0/5 into 5/5. On techniques the model already knows, the gain is consistency (it cut the
  expensive tail, not the typical run); on textbook ones, the KB lookup costs more than
  it saves.
- **Small samples, one model family (Claude), two blind labs.** These are early,
  directional results, not a benchmark. The playbooks were written by the Grimoire
  authors; the blind protocol keeps the lab authors from seeing them, not the reverse.
- Other rounds were mixed (e.g. `kid-sqli` on Sonnet 5: bare 0/3, Grimoire 2/3; one
  Grimoire run on a newer model ended in a safety-classifier refusal); all are in RESULTS.md.

> **Status (v0.1):** schema (**v1.1.0**) + 10 playbooks + compile/validate + the read-only
> stdio MCP server + passive fingerprint rules + a dev pivot-graph viewer + the eval
> harness. No hosted service. Licensed MIT.

## Layout

```
packages/schema/        Zod schema (src/index.ts) + compiler (src/compile.ts)
packages/mcp/           Local read-only stdio MCP server (3 tools), published as @grimoire/mcp
packages/eval/          Eval harness: bare vs. Grimoire on node, docker and blind labs
fingerprints.yaml       Passive fingerprint rules: observed responses -> registered signals
packages/viewer/        Vite + React + @xyflow/react local pivot-graph visualizer
playbooks/web-appsec/   Source of truth: schema-validated YAML playbooks
signals.yaml            Canonical signal registry (every playbook signal must be registered)
kb-bundle.json          Generated artifact (git-ignored) — compiled from playbooks/
```

## Quickstart

```bash
pnpm install        # pnpm 12; esbuild build is allowlisted in pnpm-workspace.yaml
pnpm typecheck      # tsc --noEmit across all packages
pnpm validate       # validate every playbook, emit kb-bundle.json (+ viewer copy)
pnpm viewer         # http://localhost:5173 — pick a playbook, click a node
pnpm --filter @grimoire/mcp start     # run the stdio MCP server from source
pnpm --filter @grimoire/mcp build     # validate + bundle dist/ (what npx runs)
pnpm --filter @grimoire/mcp smoke     # MCP handshake + one call per tool against dist/
pnpm --filter @grimoire/mcp dogfood   # token-size benchmark of tool responses
```

## MCP server

Three read-only, progressive-disclosure tools over `kb-bundle.json` (zero telemetry,
zero writes), served over stdio via `@modelcontextprotocol/server@2.x`:

- **`kb_search(query, raw_response?, limit?, include_textbook?)`** — lexical search, returns
  POINTER ROWS ONLY (`id, title, one_line, surface_match, confidence`). With `raw_response`
  (an object `{status, headers, body}`, or the raw HTTP text / the http tool's JSON as a
  string), playbooks whose required signals the response shows rank **first**, each tagged
  with `fingerprint_match` (`signals`, `rules` that fired, `missing_signals` to confirm).
  Pass an error page the server stack produced (404, 401 challenge, 5xx); the app's own
  200/403 JSON rarely carries a fingerprint. Textbook playbooks are hidden unless
  `include_textbook: true` (the reply counts them in `textbook_hidden`); `kb_match_surface`
  and `kb_get_playbook` always reach them.
- **`kb_get_playbook(id, format?)`** — four disclosure tiers, cheapest first:
  `preconditions_only` (~20% of full: applicability — target + surface + variable names) ·
  `outline` (~38%: step intents + pivots, the attack shape) ·
  `payloads_only` (~69%: everything needed to act: every step in order with payloads,
  dataflow, success indicators, async wait cues such as an OAST callback, notes and pivots;
  injection-risk payloads base64-fenced. Payloads never ship without their verification
  contract) · `full` (adds descriptive metadata).
- **Handoffs** (`next_playbooks` in `outline` / `payloads_only`): `pass_vars` is a list of
  `{from, to}` pairs (this playbook's variable → the next playbook's). A handoff runs
  **after** the step's local branch for the same outcome (`after_local`) reaches a terminal
  step, which records this playbook's verdict; without `after_local`, hand off directly.
- **`kb_match_surface(signals[]?, raw_response?, limit?)`** — signal-tree matching with the schema's AND
  semantics: a playbook matches only when **every** required signal is observed (equal or
  more specific). A namespace such as `["auth.jwt"]` hints but confirms no leaf. Near misses
  come back in `partial_matches`, each with the `missing_signals` to probe next. Full
  matches are `high` confidence when `lab_verified`, `medium` otherwise; partials are `low`.
  Pointer rows only (each with its `provenance`); explicit "no matching technique" when
  nothing overlaps. **`raw_response`** (`status`, `headers`, `body`): a response the agent
  already received; passive fingerprint rules extract the signals it shows, merge them
  with `signals`, and list them in `extracted_signals` (signal + the rule that fired).

A realistic structured path (search → preconditions → payloads) is ~14% of the tokens
of dumping all playbooks into context, and stays flat as the corpus grows.

`pnpm validate` is the gate: it fails (non-zero, bundle not written) on any schema
violation, unsupported `schema_version`, undeclared variable in `target.base_url_var` /
`consumes` / `captures` / an OAST indicator, a capture into a `constant`, `lab_verified`
without `target_lab` and `date`, unknown pivot target, duplicate id, or broken
**cross-playbook handoff**
(unknown `target_playbook`, or a `pass_vars` target that isn't an `external` variable
of the destination). Cross-playbook handoff cycles are reported as warnings.

### Signal registry (`signals.yaml`)

Every `surface.required_signals` entry must be a registered leaf. Rules: root namespaces
must be declared under `namespaces:` (new roots need review), a leaf cannot also be a
namespace, and every leaf carries a description of the observable fact. On failure,
`pnpm validate` classifies each unregistered signal and only offers a paste-ready
`signals.yaml` snippet for **genuine new leaves**:

- **typo** → `did you mean 'auth.jwt.header.kid'?`
- **namespace used as a leaf** → lists the valid leaves under it
- **undeclared root** → lists declared roots (never auto-registered)
- **new leaf under a known namespace** → shows siblings for naming consistency, then the snippet

### Passive fingerprints (`fingerprints.yaml`)

Declarative rules that turn an observed response into registered signals, so an agent
can match playbooks from what it saw (a Fastify 404 body, an Express `Cannot GET`, a JWT
in a login response) rather than from what it thought to search for. Nothing is sent to
the target. A rule matches when **all** of its conditions match:

```yaml
- id: fastify-default-404
  description: Fastify's built-in not-found handler.
  match:
    status: 404                       # a code or a list
    headers: { x-powered-by: '...' }  # name (case-insensitive) -> regex on the value
    body: '^\s*\{"message":"Route [A-Z]+:[^"]* not found",...'   # dotAll regex
    jwt_header: { alg: '^HS256$' }    # fields of any JWT found in the headers or body
  emits: [web.response.fingerprint.fastify]
  confidence: high
```

`pnpm validate` rejects a rule that emits an unregistered signal or a namespace, a regex
that does not compile, or a duplicate id, so no fingerprint can produce a signal the
playbooks and matcher do not know. Rules ship in `kb-bundle.json`.

For harness authors who want extraction to happen automatically, the package exports an
optional hook (it reads the response you pass in and sends nothing):

```js
import { fingerprintResponse } from '@grimoire/mcp';
fingerprintResponse({ status: 404, headers, body }); // → [{ signal, rule, confidence }]
```

In our evals agents seldom passed responses to the tools themselves (0 of 5 runs used
`kb_search`'s `raw_response`), so attaching these signals in your own HTTP tool is the
reliable way to use them. Grimoire's server stays read-only and never sees your traffic.

Conventions: `*.header.*` = directly observable header values, `*.verification.*` =
inferred server-side behavior, `*.present` = the mechanism exists.

## Viewer

Local dev visualizer only. Dropdown selects a playbook; the graph lays steps out by
pivot depth. Edges: **green = `on_success`**, **red = `on_failure`**, grey =
`on_completion`. Node left-border color encodes per-step `impact`. Click a node to
inspect its intent, `consumes`/`captures` dataflow, session, success indicators, and
payloads.

## Schema (v1.1.0)

`packages/schema/src/index.ts`. Built from a review of OASIS CACAO and AttackMate.
Signals are hierarchical **observable surface facts** (`auth.jwt.header.kid`,
`web.request.server_side_fetch_suspected`), never exploit names — so a prefix like
`auth.jwt` matches a whole family while a deeper path narrows.

- **From CACAO:** per-step `consumes`/`captures` dataflow, discriminated `target.kind`
  union (`web|api|cloud_principal|mcp_server|agent`), typed variables with
  `external`/`constant`, `on_completion` XOR `on_success`/`on_failure`.
- **From AttackMate:** capture mapping, restricted `condition` strings, sessions.
- **Ours:** `surface.required_signals` (namespaced, open vocabulary), the
  `success_indicators` discriminated union with `confidence`, the OAST canary
  lifecycle (`canary_var` + `correlation_id` + `timeout_ms`), per-step `impact`,
  `injection_risk` (plaintext in YAML; the future MCP server base64/fences on egress),
  and 2-tier `verified_against` provenance (`lab_verified` | `authored_unverified`).
- **Cross-playbook handoffs (v1.1.0):** `pivots.handoffs` continue a chain in another
  playbook on success/failure/completion, passing variables into the target's `external`
  vars (compile-time referential check). Surfaced to agents as terse `next_playbooks`
  pointers in `outline`/`payloads_only` so they chain without re-searching (~50 tok each).

### Friction the first 5 playbooks surfaced (→ W2 hardening backlog)

These validate cleanly today but revealed real gaps to resolve before scaling:

1. ~~**No cross-playbook pivots.**~~ ✅ Resolved in v1.1.0 — `pivots.handoffs` + the
   cross-file referential check. Two chains wired: `jwt-alg-none ⇄ jwt-kid-sqli`
   (on_failure fallback) and both JWT playbooks → `auth-admin-pivot` (on_success).
2. **OAST confidence is coarse.** `blind-ssrf-oast` needs "DNS hit but no HTTP → medium"
   as first-class async state, not two parallel indicators with hand-set confidence.
3. **Sessions are declarative only.** `session.opens`/`continues` names a session but
   doesn't model what state it carries.
4. **`condition` is an unparsed string.** Stored raw; no evaluator or grammar yet.
5. ~~**Signal taxonomy needs a registry.**~~ ✅ Resolved — `signals.yaml` + validate
   enforcement. Seeding it caught one real drift (`auth.jwt.kid.*` alongside
   `auth.jwt.header.kid`), normalized to `auth.jwt.verification.kid_in_key_lookup`.

## Next

Schema is at v1.1.0; all three MCP tools and cross-playbook handoffs ship. Next up:
scale content beyond the 5-playbook wedge, publish a signal registry, and open the
schema as a spec. Hosted outputs (Workers Streamable-HTTP MCP + REST, web app shell)
remain deferred; `@modelcontextprotocol/server@2.x` already bundles a Cloudflare Worker
provider for that.
