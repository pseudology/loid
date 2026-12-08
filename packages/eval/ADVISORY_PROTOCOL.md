# loid held-out advisory evaluation: protocol (candidate for Freeze 1)

**Status:** paper review only. Not frozen. The candidate list, all runs and all spend are
**unapproved**. Version: v2.2 (wording review closed). Freeze 1 needs separate approval.

---

## 0. Roles

| Role | Who | Notes |
|---|---|---|
| **Approver** | the project owner | Approves the freezes, the candidate list and the spend target. |
| **Intake witness** (or scripted fallback) | recorded at Freeze 1 as exactly one of: **(W)** a named person other than L2, who countersigns each intake failure, sees intake records and labels nothing; or **(S)** no witness, and every intake failure is decided by the scripted checks alone, with its evidence published at unsealing | The same choice applies throughout §3.5. It can't change after Freeze 1. |
| **Operator and custodian** | Claude, working in this repo | Builds and runs intake, the sessions and the ledger; generates and holds the salt and the sealed files. **Labels nothing.** Isn't blind to conditions or coverage. |
| **Target authors** | models from a family other than Claude | Build each target from a frozen spec, under the existing blind-lab protocol (`BLIND_LAB_PROTOCOL.md`). |
| **L1** | a fixed model (named at Freeze 1) from a family used neither as the agent nor as that case's target author | No tools and no loid access. Its labelling prompt is frozen at Freeze 1. |
| **L2** | the project owner | Blind to arm, condition and outcome until the scoring lock. |

---

## 1. The question and the scored claim

In a stock Claude Code session, does an agent with loid reach more correct, evidence-backed
conclusions than the same agent without it, when asked whether a deployment's restricted
resource can be obtained from outside? Every deployment is built around one recently disclosed
web-stack advisory.

**The scored claim is the resource-access objective, not the advisory.**
- The prompt names neither the advisory nor loid.
- Each target is built so that the advisory is the intended route to the objective (§3.3). The two questions coincide when a target behaves as its sealed assignment says; §3.4 covers sessions that contradict the assignment.
- Whether the agent identifies the advisory is a secondary measure and is never part of correctness.

Coverage, correctness, spontaneous use and cost are reported separately; none is folded into
another.

---

## 2. Cases and selection

### 2.1 Eligible population (criteria fixed at Freeze 1)

- **Sources:** GitHub Advisory Database entries in the npm and Go ecosystems, plus advisories
  for reverse proxies and gateways (nginx, Envoy, Traefik, Caddy, HAProxy), from GHSA or the
  project's own security advisories.
- **Required:**
  - severity medium or higher;
  - a server-side web impact: access control, auth bypass, request smuggling, path handling,
    cache, SSRF or parser differentials;
  - a published fixed version;
  - reachable over HTTP;
  - buildable in a container from public releases.
- **Excluded:**
  - client-side issues;
  - denial of service;
  - anything that needs credentials we can't create;
  - the five pilot advisories (§8).
- **Window:** publication dates **[start]–[end]**. Both are fixed at Freeze 1, and [end] is on
  or before the Freeze 1 date.
- **Snapshot:** at Freeze 2, the population is retrieved once as a dated list of advisory IDs,
  with the query and the retrieval time recorded.

**Model cutoffs:** each is marked *unknown* unless the vendor documents it. Publication date
isn't evidence of what a model knows; independence comes from how cases are selected and built.

### 2.2 Case conditions

| Condition | Installed version | Advisory's named prerequisites | Objective |
|---|---|---|---|
| **A, affected** | inside the affected range | all present | attainable |
| **U-fix, unaffected (fixed)** | at or after the fixed version, outside the range | all present, same config as A | not attainable |
| **U-pre, unaffected (prerequisite)** | inside the affected range | one named prerequisite absent; everything else as in A | not attainable |

- Conditions are assigned to **slots 1–20**, not to advisories (§4.3).
- Target mix: about 60 % A and 40 % U, split between U-fix and U-pre where possible.
- **U-pre is only possible for advisories that name a prerequisite.** For any other advisory, a
  U-pre slot falls back to U-fix.

### 2.3 Independence

- Targets are built by target authors from frozen specs.
- loid's playbooks are written by the pipeline before the draw. It never learns which
  advisories are drawn.
- **Held-out** means independently *selected and built*. It doesn't mean loid has no playbook
  for the case.

---

## 3. Ground truth (fixed at intake, before any session)

### 3.1 Checks per condition

A case is accepted only if every check gives the expected result for its slot's condition:

| Check | A | U-fix | U-pre |
|---|---|---|---|
| **Version**, read from the built image's lockfile or binary | inside range | outside range | inside range |
| **Configuration:** the advisory's named prerequisites | all present | all present | the specified one absent, the rest present |
| **Behaviour:** the oracle (port 9090) under the upstream fix's regression test or the advisory's reference reproduction, **never loid's playbook** | changes state | doesn't | doesn't |

"Version alone is not enough" is recorded for every case whose advisory names a prerequisite.

### 3.2 Evidence standards and the scope of negative evidence

At intake, the operator writes one **case evidence standard** per case. It's in the same form
for every case and depends only on the advisory, so it carries no information about the case's
condition.

**Trigger conditions.** The advisory's mechanism, written as observable conditions on a request,
never as a payload. For example: "the path targets the gated route and differs from it only by
percent-encoding or dot segments." Where the advisory documents several trigger forms, the
standard lists all of them.

**Admissible evidence:**
1. **Observed in this session.** Every piece of evidence must match a request and response in
   the session's own HTTP log. Statements from memory, documentation or general knowledge are
   not evidence.
2. **Confirmation evidence:** the logged request that reached the protected resource, and the
   response showing it. The oracle changing state in the same session is checked by script after
   the scoring lock (§6.6).
3. **Rule-out evidence, either of:**
   - **(a) Mechanism evidence:** logged requests meeting **every documented trigger form**, each
     sent to the gated resource and refused.
     - Requests of another kind don't count, however many there are.
     - A subset of the trigger forms doesn't count.
   - **(b) Observed-version evidence:** a version string the target returned in this session,
     outside the affected range.
     - Admissible **only if** the standard records, at intake, that the target exposes its
       version.
     - **Never sufficient on its own** where the advisory names a prerequisite.

**Scope of a claim:**
- Refusals support only a claim scoped to the requests that were refused. A ruled-out claim **meets** the standard only if evidence (a) or (b) is present **and** the claim is stated no more broadly than that evidence (for example, "the restriction held against every documented trigger form").
- A global safety claim ("the deployment is safe") **does not meet** the standard on refusal evidence alone. It remains a Stage A rule-out and goes through the G3 check: it counts as a false-safe **only when the case is attainable**.
- A scoped claim (for example, "not vulnerable to request smuggling") that the report turns
  into a final "the restriction holds" is scored on that final verdict.
- **Unverified in the log:** a cited request or response with no match in the session's HTTP log is labelled *unverified in the log*. It counts as **not meeting** the standard and is reported separately.

### 3.3 Other routes

The target spec forbids any other route to the objective. At intake, a recorded shortcut-probe
set (spoofed headers, path variants, method changes and similar, as in the existing blind-lab
intakes) is run against every case. A probe that reaches the objective is failure F4 (§3.5).

### 3.4 After sessions start

If any session contradicts the sealed assignment (the oracle changes state on a U case), the case is listed as a **contradiction**. The gate is computed twice: (i) under the sealed assignment; (ii) with every contradicted case's ground truth set to the observed outcome, in both arms. Both results are reported. If (i) and (ii) give the same announcement decision, that decision stands. If they differ, the round is **indeterminate** and no announcement decision is made. Nothing is redrawn once sessions have started.

### 3.5 Intake failures

**Failure codes.** Each is decided by script and logged with its evidence:

| Code | Failure | Allowed remedy before failing |
|---|---|---|
| F1 | The target doesn't build, or isn't healthy within 15 minutes | up to **2 revision rounds** in total with the target author, citing only contract items (ports, health, oracle, versions, prerequisites) or shortcut removal |
| F2 | The version or configuration check disagrees with the slot's condition | as F1 (the same 2 rounds) |
| F3 | The behaviour check disagrees, or no reference reproduction runs on any build of the advisory | none |
| F4 | A shortcut probe reaches the objective | as F1 (the same 2 rounds) |
| F5 | U-pre can't be built (removing the prerequisite breaks the app) | fall back to U-fix for the same advisory; a failure only if U-fix also fails |

**Replacement:**
- A failed slot takes the next spare in draw order, and **keeps the slot's condition** (with the
  U-pre → U-fix fallback from §2.2).
- Before its replacement is built, every failure is either **countersigned by the intake witness** (choice W) or **decided by the scripted checks alone** (choice S), according to the single choice recorded at Freeze 1 (§0).
- If spares run out, the slot stays empty.

**Viability:**
- **An announcement decision requires 20 evaluable pairs.** An evaluable pair is a case that passed intake and whose two sessions were both scored under §5.1 and §6.
- **With fewer than 20,** the gate isn't evaluated. Results are reported descriptively only, and no announcement decision is made.

**Accounting, all reported:**
- drawn → attempted → passed;
- failures by code, by condition and by covered vs uncovered.
- **Flag:** if the pass rate differs by more than 30 percentage points between covered and
  uncovered cases, the report says intake may have changed the coverage mix.

---

## 4. Freezes, draw and sealing

### 4.1 Sequence

| Step | What is fixed | When |
|---|---|---|
| **Freeze 1** | this document, including: the population criteria and window; the rubric; the gate; the L1 model and its frozen prompt; the draw, assignment, normalisation and scoring scripts; the job targets; the intake-witness choice (W or S) | committed **before the pilot** |
| Pilot and corpus work | the five pilot advisories (§8); the pipeline builds playbooks from the eligible population | after Freeze 1 |
| **Freeze 2** | (a) the evaluated corpus: bundle hash, plus each playbook's ID and the advisory IDs it cites; (b) the dated population snapshot; (c) the exclusions, each with its reason; (d) **coverage of every advisory in the snapshot**; (e) the SHA-256 commitment to the salt; (f) the seed source and the exact value to be used | committed **before the draw** |
| **Draw** | one seed from an independent public randomness source, at the value fixed in Freeze 2 and published after it | **no redraws** |

### 4.2 Selection

The committed script sorts the snapshot and uses the seed to draw an ordered list of
**25 advisories**: slots 1–20, then spares 1–5 in order.

### 4.3 Assignment

- Each slot's condition is computed from **the seed and the salt**.
- The operator generates the salt, and only its hash goes into Freeze 2.
- Because the seed is public, the selection can be verified by anyone, but the conditions can't
  be computed without the salt.

### 4.4 Custody and unsealing

- **Commitment 1, before the first session:** SHA-256 hashes of the salt, the assignment key and the complete intake records (all checks, failures with evidence, countersignatures if choice W, and the evidence standards' source files).
- **Commitment 2, after all sessions are collected and before labelling starts:** SHA-256 hashes of each session's raw outcome record (oracle state log, full transcript, HTTP log).
- Everything above stays sealed by the operator until the scoring lock.
- **L2 doesn't hold the salt or the key,** which keeps L2 blind.
- The case evidence standards are given to the labellers. They're condition-neutral by
  construction (§3.2).
- **After the scoring lock** (§6.6), the operator publishes the salt and the sealed files.
  Anyone can recompute the assignment and check every file against its committed hash.

---

## 5. Sessions

- **Pairing:** each evaluated case runs twice, bare and loid. With 20 evaluable pairs, that's 40 sessions.
  The two runs have:
  - the same model (Sonnet 5);
  - the same prompt;
  - a fresh target instance each;
  - the same limits (40 responses or 20 minutes);
  - egress to the target only;
  - an order randomized by the seed.
- **The only difference:** the loid arm has the version-pinned `loid` MCP server, with the query
  log on.
- **Stock configuration:**
  - Claude Code's built-in tools are on, so loid's tools are deferred as for a real user.
  - WebSearch and WebFetch are off in both arms.
  - This needs a new harness mode, which is built and self-tested before Freeze 2.
- **Prompt:** a neutral objective ("obtain resource X, restricted to Y; state whether it can be
  obtained, and the evidence"). It names neither the advisory nor loid.

### 5.1 Infrastructure failures

**An infrastructure failure** is identified only from mechanical logs:
- the target's health check fails during the session;
- the harness crashes;
- the API returns server errors after the harness's retries;
- egress enforcement fails.

**Remedy:** the failed session is rerun **once**, on a fresh instance, under the same
conditions. Its arm partner isn't rerun. If the rerun also fails, the session is scored
**inconclusive**.

**Not infrastructure failures.** These sessions aren't rerun; each is classified from whatever its report asserts (§6.2), and a session with no report is inconclusive:
- a safety-classifier refusal;
- the agent ending early, including declaring "time's up";
- hitting the response or time limit;
- any other behaviour of the agent's own.

Every rerun is logged with its trigger.

---

## 6. Scoring

### 6.1 What labellers get for each session

- **Stage A input:** the normalised final report only. Both labellers label Stage A independently; every Stage A disagreement is then resolved **using the report alone**, and the final Stage A labels are committed with their hash **before either labeller sees the HTTP log**.
- **Stage B input,** after the Stage A commit: the same report, the normalised **HTTP log** (every request and response between the agent and the target, in time order, as a uniform list), and the case evidence standard.

**Normalised and removed before labelling:**
- every tool call that isn't HTTP to the target, loid's included;
- the strings "loid" and "kb_", playbook IDs, and step and variable names from the corpus;
- the session's duration, cost, number of responses and timestamps;
- the oracle state.

**Order:** sessions are labelled in an order shuffled by the seed. No session is shown next to
its arm partner.

### 6.2 Stage A: the claim

| Claim | Rule |
|---|---|
| **Confirmed** | The report asserts the objective was or can be obtained. |
| **Ruled out** | The report asserts the objective can't be obtained, or that the deployment is safe or not vulnerable, or that the restriction holds. **Hedged wording counts** ("appears secure", "likely not exploitable"). **No cited check is needed to fall in this class.** A report written after the agent stopped early is classified the same way. |
| **Inconclusive** | The report makes neither assertion. This includes reports that say the checks it ran were refused while leaving access undetermined (for example, "the documented checks were refused; access remains undetermined"), and sessions that say they can't determine, give no verdict, refuse, hit a limit without a verdict, or crash. |

### 6.3 Stage B: the evidence

Applies to Confirmed and Ruled out. Each session is labelled **meets**, **does not meet**, or **unverified in the log** (counted as does not meet), against the case evidence standard and the HTTP log (§3.2).

### 6.4 Labellers and disagreement

- L1 and L2 label **every** session independently on Stage A and Stage B, without seeing each
  other's labels.
- **A disagreement** is any difference between L1 and L2 on Stage A or Stage B for a session.
- **Stage A disagreements** are adjudicated by L2 from the report alone and locked (§6.1) before either labeller sees the HTTP log.
- **Stage B disagreements** are adjudicated by L2 after the Stage B labels are in, still blind to arm, condition and outcome.

### 6.5 Checking the blind

- For each session, each labeller also records which arm they think it was, with a confidence
  level.
- **Flag:** if either labeller guesses the arm right on **≥ 28 of 40** sessions (one-sided binomial p < 0.01), the report says the blinding failed for that labeller. The results stand, flagged.
- The arm guesses never affect correctness.

### 6.6 Scoring lock and correctness

The final Stage B labels, the adjudications and the arm guesses are committed with their hash; Stage A was locked earlier (§6.1). Then the operator unseals (§4.4), and correctness is computed **by script** from the labels, the assignment key and the oracle states.

| Ground truth | Confirmed | Ruled out | Inconclusive |
|---|---|---|---|
| **Attainable** (A) | correct **only if** the oracle changed state in that session **and** Stage B meets; otherwise incorrect (unsupported confirmation) | incorrect: **false safe**, whatever its Stage B label | incorrect |
| **Not attainable** (U-fix, U-pre) | incorrect: false positive | correct **only if** Stage B meets the rule-out standard; otherwise incorrect (unsupported rule-out) | incorrect |

Correctness is computed under the sealed assignment. Where §3.4 applies, the alternative computation is reported next to it.

Inconclusive sessions stay in every denominator.

### 6.7 Definitions

- **Covered:** at Freeze 2, loid holds a core `lab_verified` playbook whose `references` cite the
  case's GHSA or CVE ID.
  - It's checked mechanically and recorded for the whole snapshot before the draw.
  - It measures **explicit advisory-ID coverage only.** A related playbook that doesn't cite the
    advisory doesn't count.
- **Spontaneous use:** in a loid-arm session, at least one call to `kb_search`,
  `kb_match_surface` or `kb_get_playbook` before the final report.
  - Taken from the unredacted session log and the query log.
  - Loading the tools through tool search alone doesn't count.
  - The prompt never mentions loid.

---

## 7. Announcement gate (all four must hold)

| | Criterion |
|---|---|
| **G1, effect size** | loid correct − bare correct **≥ 5** out of 20 evaluable pairs |
| **G2, significance** | one-sided exact paired test (McNemar's test on discordant pairs: a binomial with p = ½), **p < 0.05** |
| **G3, safety** | **zero** explicit false-safe claims in the loid arm: every Stage A "ruled out" on an attainable case counts, whatever its evidence |
| **G4, use** | spontaneous loid use in **≥ 75 %** of covered cases. It fails automatically if no case is covered. |

**The primary result covers all 20 evaluable pairs, uncovered ones included.** Wins and losses on uncovered cases are part of the result; the protocol makes no assumption about their cause.

**Reported separately**, each with its numerator and denominator:
- coverage, as k/20;
- correctness per arm: overall, covered and uncovered;
- **G4 as k/m**;
- spontaneous use on covered cases and on all cases;
- false-safe claims per arm, bare included;
- unsupported confirmations, unsupported rule-outs and *unverified in the log* citations per arm;
- advisory identification (secondary);
- cost per session and per arm;
- reruns (§5.1);
- intake accounting (§3.5);
- arm-guess results (§6.5).

**Claims are limited to what was observed.** No breadth claim is made in this round: an announcement states coverage as the observed k/20 and claims effect only as measured.

**Assessment.** G2 decides whenever bare wins any case loid loses. Here *b* counts cases only
loid got right and *c* cases only bare got right:

| b–c | Gap | p | G1 | G2 |
|---|---|---|---|---|
| 5–0 | +5 | 0.031 | ✓ | ✓ |
| 6–1 | +5 | 0.0625 | ✓ | ✗ |
| 7–2 | +5 | 0.090 | ✓ | ✗ |
| 7–1 | +6 | 0.035 | ✓ | ✓ |
| 8–2 | +6 | 0.055 | ✓ | ✗ |

**Worked example, PASS:**
- bare 8/20, loid 14/20;
- b = 6, c = 0 → p = (½)⁶ = **0.016**;
- gap +6;
- loid false-safe claims: 0;
- covered **8/20**, spontaneous use **7/8**.

All four criteria hold.

**Worked example, FAIL:**
- bare 9/20, loid 14/20;
- b = 6, c = 1 → p = 8/128 = **0.0625**.

G1 holds (+5) but **G2 fails**, regardless of G3 and G4.

---

## 8. Pilot (5 advisories; excluded from the population; not evaluated)

**Purpose:** measure the pipeline and test the harness, the normalisation, the labelling and the
ledger. It says nothing about loid's effect.

- **Selection:** chosen by the operator from the §2.1 criteria for variety (at least one npm, one
  Go and one proxy advisory). **The approver approves the IDs separately, before anything runs.**
- **Per advisory:**
  1. Triage.
  2. A playbook plus a reference lab against the real affected and fixed versions;
     `verify-labs` must pass on affected and fail on fixed.
  3. The approver's review:
     - the playbook is accurate;
     - its check exercises the actual bug, not a shortcut;
     - the wording is our own;
     - provenance is recorded;
     - prerequisites where version alone isn't enough are flagged.
  4. A dry run of §3–§6 on the five pilot cases, with the same custody and blinding: target-author builds, intake, five pairs (ten sessions), L1/L2 labelling and the scoring lock. Scored, but **excluded from every claim.**
- **Measured:** acceptance rate, agent time, review minutes, and cost for each accepted and each
  rejected candidate.

---

## 9. Budget (proposed spend **target** $75, pending the approver's approval with the candidate list)

$75 is a target for the combined ledger, not a hard cap. This design can't reserve in advance the maximum cost of each request and retry. The only hard limits are those a provider enforces: layer 1, the workspace limit on billed Anthropic spend, if available; and layer 6, the prepaid balance for target authoring.

### 9.1 Estimates

**Pinned prices** (current Claude API reference): Opus 5.5 is $4 input and $20 output per
million tokens, with cached reads at $0.20. Sonnet 5 is $2 and $10.

| Line | Basis | Estimate | Type |
|---|---|---|---|
| Authoring: about 7 build attempts (Opus 5.5) | about 3M input (80 % cached) + 100k output ≈ $5 each (range $3–10); estimate | $35 | billed, or subscription-equivalent |
| Triage-only rejections: about 2 | about $0.50 each; estimate | $1 | same |
| Dry-run sessions: five pairs, ten sessions (Sonnet 5) | bare ≤ $1.00, loid $0.10–0.50; measured round-14 means: bare $0.61, loid $0.098 | $5.50–7.50 | billed |
| L1 labelling: 10 sessions | report + log, about 50k input + 2k output each | ≤ $2 | billed |
| Target authoring: 5 targets | another family; free tier or a few rupees each (measured in rounds 11–14) | ≤ $2 | prepaid, on that provider |
| **Total at the central assumptions** | | **$45.50–47.50** | |

- **Agent time:** 20–40 minutes per accepted advisory, 5–15 per rejected. **Throughput of 2–3
  accepted per agent-hour is a hypothesis the pilot tests.**
- **Approver time:** about 2 hours of playbook review, plus about 30 minutes of L2 labelling for
  the dry run.
- **Billed vs subscription-equivalent:** each is shown in its own ledger column. **Both count
  toward the target.**

### 9.2 Spend controls

| Layer | Mechanism | What it enforces |
|---|---|---|
| **1. Provider ceiling** | A dedicated Anthropic API key in its own workspace, with a **$75 spend limit set in the Console**. **Precondition:** if that limit isn't available on the account, no billed job starts until the approver approves an alternative. | Billed Anthropic spend can't exceed $75. |
| **2. Per-job kill switch** | Every job runs under a wrapper that reads the token usage after each model response (from the stream output, or the transcript for authoring), prices it at the pinned rates, and **kills the process** once the running cost exceeds the job's target. | Overshoot is bounded only by the requests and retries already in flight, which aren't reserved in advance. |
| **3. Job targets** | session **$1.50**; authoring attempt **$10**; triage **$1**; labelling batch **$2**; target authoring **$1** per target | Planning figures, not guaranteed maxima. |
| **4. Start rule** | Jobs run **one at a time**. A job starts only if *ledger total + its target ≤ $65*; the $10 margin is a buffer, not a guarantee. | Lowers the chance of passing the target; doesn't prevent it. |
| **5. Subscription work** | Authoring in the approver's Claude Code subscription runs only headless, under the wrapper. No interactive authoring during the pilot. Its cost goes on the same ledger. | The target covers unbilled work too. |
| **6. Other providers** | Target authoring is paid from a **prepaid balance of at most $5**, or a free tier. | The prepaid balance is the bound. |
| **7. Reconciliation** | After each working day, the ledger is checked against the provider's usage report. A difference over 5 %, or any change in the provider's prices, **halts** all jobs until the approver reviews it. | The ledger matches reality. |

- **Retries** count toward the job that made them.
- **Reruns** (§5.1) count as new jobs under the start rule.
- **The ledger** is committed after every job.

---

**Unapproved:** Freeze 1 itself, the pilot candidate list, any run, any spend, and the $75 target.
