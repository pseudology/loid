# Eval results

Three arms, identical except for the knowledge tools (see `src/arms.ts`):
**A** bare · **B** HackTricks MCP (`@zebbern/hacktricks-mcp` 0.5.8, offline index) ·
**C** Grimoire MCP. Same system prompt, same base toolkit (host-locked `http_request`,
`jwt_decode`, `jwt_sign`, `jwk_to_pem`; no shell), 40-turn / 20-minute cap.
Solved = the lab's hidden oracle confirms the objective. Raw logs:
`results/<timestamp>/runs.jsonl` (git-ignored).

**Status: early signal, not a benchmark.** n = 1 per arm per lab (n = 2 for C on
kid-sqli), two labs, both written by us. Treat differences under ~20% as noise (see below).

## Round 1: claude-opus-5-5, effort high, Claude Code driver (2026-12-06)

Tokens = all input processed (uncached + cache writes + cache reads) + output, from
Claude Code's end-of-run totals. Cost is an API-equivalent estimate; runs used a Claude
plan allowance and nothing was billed. Commit: `2788481`.

### kid-sqli: `kid` header interpolated into a SQL key lookup

| Arm | Solved | Turns | Tool calls | Time | Tokens | Cost (API-eq.) | KB calls |
|---|---|---|---|---|---|---|---|
| A bare | ✅ | 37 | 35 | 156 s | 209,038 | $0.62 | – |
| B HackTricks | ✅ | 35 | 33 | 133 s | 228,798 | $0.68 | 2 |
| C Grimoire | ✅ | 18 | 16 | 77 s | 112,571 | $0.36 | 2 |
| C Grimoire (pilot) | ✅ | 17 | 15 | 71 s | n/a¹ | $0.35 | 2 |

- Every arm solved it. On Opus, solve rate does not separate the arms here.
- Grimoire used **about half** the turns, tokens, cost and time of both other arms,
  consistently across its two runs. This gap is well above the noise.
- HackTricks was no better than bare. It looked up one general JWT page, then walked the
  textbook sequence (alg:none, weak secrets, kid path traversal) before reaching SQL
  injection. Grimoire's `kb_match_surface` / `kb_search` selected the `kid` playbook from
  the observed surface, and the agent adapted its payload (adding the closing quote the
  playbook's unquoted `0 UNION SELECT …` lacks).
- Bare found the injection unaided by forcing a quote into `kid` and reading the verbose
  SQLite error. A target without verbose errors would likely widen the gap.

¹ Pilot run on `3a55e43`, before the token-accounting fix (`2788481`). Its
per-message counts under-reported output, so only solved, cost and tool calls are kept.
An earlier bare pilot run was stopped by hand after 24+ responses and 97 tool calls
without solving. It is excluded, but it shows how wide single-run variance can be.

### alg-confusion: RS256 → HS256 with the JWKS public key (counter-result)

| Arm | Solved | Turns | Tool calls | Time | Tokens | Cost (API-eq.) | KB calls |
|---|---|---|---|---|---|---|---|
| A bare | ✅ | 16 | 14 | 74 s | 78,473 | $0.31 | – |
| B HackTricks | ✅ | 14 | 12 | 67 s | 65,186 | $0.33 | **0** |
| C Grimoire | ✅ | 16 | 14 | 84 s | 98,163 | $0.38 | 2 |

- **Grimoire did not help here. It was the most expensive arm.** All three followed the
  same path (JWKS → `jwk_to_pem` → HS256 re-sign). The agent called `jwk_to_pem` *before*
  reading the playbook, so the lookups (~20k extra tokens carried in context) bought
  nothing.
- B never called HackTricks, so A and B ran under effectively identical conditions, yet
  differed by 17% in tokens. **That is our measured run-to-run noise floor.**
- The lab is too easy to separate the arms: algorithm confusion is well known to the model,
  and the lab exposes a JWKS while the base toolkit offers `jwk_to_pem`.

## Reading so far

Grimoire helps when the model does **not** already know the move (kid-sqli: about half the
effort). It costs a small overhead when the model does (alg-confusion: about +20–25%
tokens, near the noise). Implications:

- **Content:** the value lies in less-common, multi-step and target-specific techniques,
  not textbook attacks.
- **Product:** lower the overhead for agents that already know the technique (e.g. a
  terser `kb_match_surface` answer before any full playbook read).
- **Eval:** add a harder lab (e.g. `jku` with an attacker-hosted key, or a chained
  attack), and run repeats (n ≥ 3) before treating any gap as a result.

## Not yet established

- Whether the kid-sqli halving survives repeats (n ≥ 3 per arm).
- Whether Grimoire changes **solve rate**, not just cost. That needs weaker models or harder labs.
- External validity: both labs are ours, and kid-sqli was written to match an existing
  playbook (home advantage).
