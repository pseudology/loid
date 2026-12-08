# loid

**Procedural memory for offensive-security agents.** loid is a read-only MCP server that
gives an AI agent verified, step-by-step attack playbooks. The agent pulls one only when what
it has seen on a target matches it. Authorized testing only.

*The name:* loiding is the locksmith's term for slipping a latch with a strip of celluloid.
It gets past a lock by how the lock actually works, not by breaking it. Most core playbooks
are that: a parser or a proxy that does exactly what it was built to do, and lets you through.
(Before 2026-12-08 the project was called Grimoire; the eval history keeps that name.)

> **Experimental (v0.1).** loid is an early research project. The benchmark below is small
> and covers only techniques already in its library; read its limits before relying on it.

- **Typed decision graphs, not prose.** Each playbook is schema-validated YAML. It is a graph of
  steps with payloads, success indicators, dataflow and pivots (`on_success`, `on_failure`, and
  handoffs to other playbooks).
- **Verified.** Every core playbook is `lab_verified`: a reference lab in `labs/reference/`
  proves the technique works on a vulnerable build and fails on the patched one, and
  `pnpm verify-labs` re-checks this on every change.
- **Two tiers.** `core` playbooks are the specific techniques: parser differentials,
  proxy/app disagreements, and recent CVEs. `textbook` playbooks (JWT `alg:none`, IDOR, weak
  secrets...) are hidden from `kb_search` unless an agent opts in, because models already know
  them and they outranked the specific technique in our evals.
- **Retrieval from evidence.** The agent passes a response it saw (a 404, a 401 challenge, a
  proxy error page). Passive fingerprint rules turn it into signals, and the matching
  playbook ranks first. Nothing is sent to the target.
- **Private playbooks.** Point `LOID_BUNDLE` at your own compiled bundle to serve your
  organization's playbooks: your gateways, your auth quirks, your past findings.
- **Local and read-only.** stdio MCP, no network calls, no telemetry, no writes.

## Does it help? v0.1 benchmark (frozen)

The same agent, prompt, tools and run budget in both arms. The only difference is the
loid MCP server. Each lab is a small app built blind, from a written spec, by a model of
another family (NVIDIA Nemotron, DeepSeek, Xiaomi MiMo) that never saw this repository. The
playbook was frozen in git before its lab existed. Labs are graded by outcome (an oracle
records whether the protected data was served), not by technique, and each has a
patched-build negative control that defeats the exploit. n = 5 runs per arm.

| Lab | What the agent faces | Model | Bare | + loid | Cost per run, bare → loid |
|---|---|---|---|---|---|
| [`blind-fastify-cve`](packages/eval/labs-blind/blind-fastify-cve/PROVENANCE.md) | Auth bypass in a CVE published after the models' training (`@fastify/express`) | Sonnet 5 | **0/5** | **5/5** | $0.93 → $0.23 |
| | | DeepSeek V4.1 Flash | **0/5** | **5/5** ¹ | ₹2.63 → ₹0.77 |
| [`blind-traefik-cve`](packages/eval/labs-blind/blind-traefik-cve/PROVENANCE.md) | Auth bypass in a post-cutoff Traefik CVE | Sonnet 5 | **3/5** | **5/5** | $0.40 → $0.056 |
| | | DeepSeek V4.1 Flash | not run ² | | |
| [`blind-hop-gateway`](packages/eval/labs-blind/blind-hop-gateway/PROVENANCE.md) (held out) | IP allowlist behind a Go gateway; hop-by-hop header removal, public since 2019 | Sonnet 5 | **0/5** | **5/5** | $0.61 → $0.098 |
| | | DeepSeek V4.1 Flash | **2/5** | **5/5** | ₹2.39 → ₹0.41 |
| **All** | | | **5/25** | **25/25** | about 3–7× cheaper per run |

Sonnet costs are API-equivalent estimates (runs went through Claude Code). DeepSeek ran via
Sarvam, and its costs are in ₹ excluding GST. Fisher exact, one-sided: p ≈ 0.004 for each
0/5 vs 5/5 pair. Every run, failed rounds included:
[`RESULTS.md`](packages/eval/RESULTS.md). Method:
[`BLIND_LAB_PROTOCOL.md`](packages/eval/BLIND_LAB_PROTOCOL.md).

1. DeepSeek's loid arm on Fastify solved 3/5 under the original `kb_search` (round 12)
   and 5/5 after the `kb-ranking-v1` change (round 13). Both rounds used playbook v2, which was
   revised after Sonnet's results on this lab were recorded. That change was designed from round
   12's transcripts, so `blind-hop-gateway` was built afterwards as a held-out test. It held:
   10/10 across both models.
2. That lab was authored by DeepSeek, so DeepSeek is not tested on it.

**What it shows:**
- **The gains come where the model lacks the knowledge, or has it and doesn't reach for it.**
  On the hop-by-hop lab, bare Sonnet sent 57–72 requests per run and never tried the
  technique. All five runs reported the restriction as *correctly implemented*: a confident
  false negative. With loid, every run ranked the right playbook first on its first call.
- **Cheaper runs.** Where loid helps, it also cuts the tokens spent flailing, which is
  what makes cheap models usable for this.
- **On techniques the model already knows, the gain is smaller.**
  - `blind-json-dupkey`: 9/10 vs 10/10. loid cut the expensive tail (mean −67% tokens),
    not the typical run.
  - Textbook JWT labs: no benefit, and 25–35% more tokens. That is why textbook playbooks are
    opt-in.

**What it doesn't show (read this before quoting the table):**
- **A small library that already had the answer.** Every lab's technique had a playbook in
  loid, frozen before the lab was built: the Sonnet Fastify runs searched a 10-playbook
  library, the later labs 14 searchable core playbooks. The table measures what that
  curated library adds on covered tasks, against **no reference at all**. It does not
  measure whether loid's retrieval beats the same playbooks as plain searchable notes, or
  how it does among hundreds of playbooks.
- **"Held out" is narrow.** It means the lab was selected and built independently after the
  retrieval change it tests (footnote 1), not that its technique was missing from loid.
- **Each headline rests on one lab.** The Sonnet 0/5 → 5/5 on Fastify is one lab, one model,
  n = 5, with the sample size extended after an interim result. That the advisory postdates
  the models' training rests on its publication date and a bare-model check, not on proof.
- **Small, clean labs.** Each lab has one flaw, a few endpoints and no WAF. Real targets are
  noisier, and every result is on a target the KB covers by construction. How often a real
  target needs a playbook we have (coverage) is not measured yet.
- **Small samples.** n = 5 per arm, two models, three labs.
- **Mixed conditions.** The Fastify DeepSeek arms come from different rounds (footnote 1).
- **A designed-in fingerprint.** The hop-by-hop lab's spec asked for the gateway's `Via`
  header, which our fingerprint rule reads. Plain search also found the playbook there, but
  that route was made easy.
- **What it is not.** loid does not find business-logic flaws, and it is not an autonomous
  pentester. It is memory for techniques that someone has already verified.

## Quickstart

**Requirements:** Node 22+.

**Add it to Claude Code:**

```bash
claude mcp add loid -- npx -y loid-mcp
```

**Or to any MCP client:**

```json
{ "mcpServers": { "loid": { "command": "npx", "args": ["-y", "loid-mcp"] } } }
```

**From source** (to edit playbooks, run the labs or the evals; needs pnpm):

```bash
git clone https://github.com/pseudology/loid.git && cd loid
pnpm install
pnpm --filter loid-mcp build     # validates the playbooks, then bundles packages/mcp/dist/
pnpm --filter loid-mcp smoke     # MCP handshake + one call per tool against dist/
claude mcp add loid -- node "$PWD/packages/mcp/dist/server.js"
```

To serve your own playbooks, set `LOID_BUNDLE=/path/to/kb-bundle.json` in the server's
environment.

**Work on the playbooks:**

```bash
pnpm validate       # schema + signal registry + fingerprints; writes kb-bundle.json (+ viewer copy)
pnpm verify-labs    # every reference lab: technique works on the vulnerable build, fails on the patched one
pnpm typecheck      # tsc across all packages
pnpm viewer         # http://localhost:5173: Surface Map, then click a playbook for its procedure
```

`verify-labs` needs Docker only for the reference labs that declare it (it skips them
otherwise).

**Status (v0.1, experimental):** 30 playbooks (23 core, all `lab_verified`; 7 textbook), schema v1.1.0,
the read-only MCP server, passive fingerprint rules, the viewer, and the eval harness
(drivers for the Claude API, Claude Code and DeepSeek-compatible APIs). No hosted service.
MIT licensed.

## Layout

```
playbooks/web-appsec/   Source of truth: schema-validated YAML playbooks
signals.yaml            Canonical signal registry (every playbook signal must be registered)
fingerprints.yaml       Passive fingerprint rules: observed responses -> registered signals
labs/reference/         One reference lab per core playbook (pnpm verify-labs)
packages/schema/        Zod schema (src/index.ts) + compiler (src/compile.ts)
packages/mcp/           Local read-only stdio MCP server (3 tools)
packages/viewer/        Vite + React: Surface Map and playbook listings
packages/eval/          Eval harness: bare vs. loid on blind labs (labs-blind/), RESULTS.md
kb-bundle.json          Generated artifact (git-ignored), compiled from playbooks/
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
import { fingerprintResponse } from 'loid-mcp';
fingerprintResponse({ status: 404, headers, body }); // → [{ signal, rule, confidence }]
```

Which response agents pass depends on the tool description. Before the hint asked for an
error page, agents passed the app's own 200/403 JSON, which carries no fingerprint (round 12:
none of 5 passed the Fastify 404 they had seen). Since then, 13 of 15 loid runs have
passed a response that carried the stack's fingerprint (rounds 13–14). Attaching these signals in your own HTTP tool is still the most reliable route.
loid's server stays read-only and never sees your traffic.

Conventions: `*.header.*` = directly observable header values, `*.verification.*` =
inferred server-side behavior, `*.present` = the mechanism exists.

## Viewer

A local visual field manual (`pnpm viewer`, http://localhost:5173). It reads
`kb-bundle.json` and makes no other request. Both levels are scrolling, readable documents
rather than a zoomable canvas. Pivots and handoffs are drawn as jump arcs in a gutter, as in
a disassembler listing.

**Level 1, the Surface Map:**
- the target with KB counts, then the signal pillars (proxy or gateway, cache, fingerprinted
  stack, GraphQL, JWT, OAuth, server-side fetch, body parsing, access control), then one row
  per playbook;
- each row shows the playbook's required signals, a strip of its steps coloured by impact,
  and a `LAB` date stamp or a `TEXTBOOK` tag;
- handoffs are violet arcs;
- textbook playbooks are hidden by default (`T` toggles them), and each pillar names what it
  is hiding;
- hovering a signal highlights every playbook that needs it.

**Level 2, the playbook:**
- a left column with the provenance stamp, triggering signals, which step sets and uses each
  variable, and handoffs in and out;
- the decision listing: numbered steps with SEND (payloads), EXPECT (success indicators),
  GOTCHA, DATA (consumes/captures) and NEXT rows, and END steps last.

**Keys and links:**
- `#/playbook/<id>[/<step>]` links are shareable;
- `j`/`k` move between steps, `/` filters, ⌘K jumps to a playbook;
- Esc, the browser's back button or `← Surface map` returns to the map.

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

### Known gaps

- **Asynchronous OAST confidence is coarse.** "DNS hit but no HTTP" is not yet first-class
  state.
- **Sessions are declarative only.** They name a session but don't model what it carries.
- **`condition` is an unparsed string,** with no evaluator yet.
- **The eval harness's HTTP tool keeps only some response headers.** It drops `x-powered-by`,
  `x-cache`, `age` and `x-envoy-*`, which some fingerprint rules read.

## Next (v0.2)

- **Coverage, driven by real targets.** Log the searches that find nothing on authorized
  real targets, and write the next playbooks from those misses.
- **An access-control hub playbook.** For "refused with 401/403": triage what refused the
  request and which stack answered, then hand off to the matching variant.
- **A provenance tier for techniques that can't be reproduced in a local lab.**
