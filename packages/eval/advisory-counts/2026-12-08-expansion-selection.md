# Playbook expansion: selection of the first batch (2026-12-08)

> **Locked: 12 mechanism groups, ranked by how many pre-September-2026 advisories they cover.**
> Selected by an aggregate count of public advisories published **before 2026-09-01**. No
> advisory from the §2.1 evaluation window (2026-09-01 to 2026-11-30) was retrieved or read
> for this selection.

**Purpose.** This chooses which `core` playbooks to write next, by a rule fixed before any of
them is written. It is not part of `ADVISORY_PROTOCOL.md`, and it changes nothing there: the
protocol's own corpus work and coverage check (§2.1, §6.7, Freeze 2) are separate. These
playbooks cite pre-September advisories, so they cannot count as **covered** for any
window advisory under §6.7.

## Rule

1. **Sources:** the same as the §2.1 preliminary count (`2026-12-08-aggregate.md`):
   GitHub-reviewed advisories in npm and Go, and the repository advisories of Envoy, Traefik
   and Caddy. nginx and HAProxy were not queried; they contributed nothing to the window count.
2. **Dates:** published **2025-01-01 to 2026-08-31**; severity medium, high or critical.
3. **Scope:** an affected package on the component allowlist (protocol Appendix A.1), or one of
   the three proxies.
4. **Exclusions:** advisories whose only CWEs are denial of service, ReDoS or XSS (CWE-400,
   401, 404, 405, 407, 409, 674, 770, 771, 772, 776, 789, 834, 835, 920, 1050, 1325, 1333;
   CWE-79, 80, 83–87). "Duplicate Advisory" entries are dropped.
5. **Grouping:** advisories are grouped by **mechanism** (what a playbook covers), not by CWE,
   using one recorded keyword rule per group over the advisory title. The rules were written
   by reading the in-scope titles; that is a judgement step, and the counts are approximate.
6. **Tier:** every playbook in this batch is `core` (wire-level or multi-step, not a technique
   models already reach for). Each must be written in our own words, cite its pre-September
   advisories, and be `lab_verified` against a reference lab on the real vulnerable and fixed
   versions before it counts.

## Counts

- **Retrieved:** 2026-12-08T18:00:17Z (UTC).
- 5,590 unique advisories (deduplicated by CVE ID, else GHSA ID); **394** in scope; 77 of those
  carry only excluded CWEs.
- **82** in-scope advisories fall into the 12 groups below (each in exactly one group).

Top in-scope CWEs after the exclusions, for context: CWE-22 (23), CWE-863 (23), CWE-20 (22),
CWE-601 (17), CWE-345 (15), CWE-290 (13), CWE-288 (12), CWE-285 (10), CWE-287 (10), CWE-918 (10).

## The first batch

| # | Mechanism | Advisories |
|---|---|---|
| 1 | In-app middleware matcher vs router: encoded characters, encoded slash, double encoding, repeated or trailing slash skip path-scoped auth | 20 |
| 2 | Forwarding headers trusted for auth decisions: `X-Forwarded-Prefix`, `X-Forwarded-Uri`, and the `X-Forwarded-For` trust chain (leftmost vs rightmost). Basic `X-Real-IP` spoofing is out of scope: models already try it | 7 |
| 3 | `Host` / `X-Forwarded-Host` steers a server-side fetch or a backend route | 9 |
| 4 | Framework-internal routes or headers that skip middleware | 7 |
| 5 | Cross-user cache leakage: the cache key ignores `Authorization`, `Cookie`, `private` or the query | 7 |
| 6 | Forward-auth identity injection through header-name variants the proxy does not strip | 6 |
| 7 | Rewrite or strip-prefix middleware traverses into protected routes | 5 |
| 8 | IP allowlist bypass with non-canonical addresses | 5 |
| 9 | Account linking on an unverified or mis-parsed email | 5 |
| 10 | Route rules that are case-sensitive while the router is not | 4 |
| 11 | A malformed `Content-Type` skips body-schema validation | 4 |
| 12 | Repeated-header value differential between the auth layer and the app | 3 |

**Left out of this batch:**
- open redirect through `//`, `\` or scheme-less normalisation (about 12; lower impact, not on
  the Appendix A.2 list);
- request smuggling and shared-pool response poisoning (need a raw-socket tool);
- mTLS/SNI bypasses (need TLS-layer control);
- OAuth token races (need concurrent requests);
- server-side prototype pollution (likely `textbook`).

## Record-level data

Kept by the operator outside the repository: the raw responses, the 82-advisory mapping and the
scripts that produced it. Their SHA-256 hashes, so the mapping can be checked later:

```
1fcfd2af6fbf835458296cfe5c83200abf3d50f7c4af09a695d76d072c55832b  group-mapping.json
be6daf4ece6a2fe3c79485b09fc37374beb215b2d07055f8c94f66b4af75bdeb  groups.py
7c0d4737f67ab180bbb85eb23609ca6d3f642c993342541d5e27bd2b846723b5  rank.py
```

## Limitations

- **Keyword grouping on titles** misses advisories whose title doesn't name the mechanism, so
  each count is a lower bound for its group.
- **CWE tags depend on data quality**; 18 in-scope advisories have none (they can still be
  grouped by title).
- **The allowlist is the operator's**; a different component list changes the counts.
- **Sources can revise records**; a later retrieval may differ.
