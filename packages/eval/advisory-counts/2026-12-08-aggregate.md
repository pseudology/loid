# Preliminary aggregate count of the §2.1 population (2026-12-08)

> **48 preliminary matches; all 48 await eligibility review.**

**Status: preliminary.** A read-only count for the draft protocol (`ADVISORY_PROTOCOL.md`, v2.3,
commit `331f957`). It is **not** the Freeze 2 snapshot and has had **no eligibility review**.
Freeze 1, candidate selection, runs and spend are unapproved.

- **Retrieved:** 2026-12-08T16:22:41Z (UTC).
- **Window:** publication dates 2026-09-01 to 2026-11-30, inclusive.
- **Severity:** medium, high or critical.
- **Inclusion rule:** §2.1 rules 1–3, with the lists in Appendix A of the protocol (the input
  file's SHA-256 was `cbdd01657de8169f7208c0ae4647518a7b75c18ae2ada5bec0b87d61643ddbd5`). The lists were written before any
  individual advisory was retrieved; only aggregate window totals had been seen.

## Result

**48 advisories (preliminary)** pass the inclusion rule after deduplication. **All 48 still need
the Freeze 2 eligibility review** (published fixed version, reachable over HTTP, buildable in a
container, and the client-side, DoS and credentials exclusions).

| Source | In window, medium or higher | Pass the rule |
|---|---|---|
| GitHub-reviewed advisories, npm and Go | 1,283 | 36 (25 npm, 11 Go) |
| Traefik repository advisories | 27 | 13 (9 not in the npm and Go set) |
| Caddy repository advisories | 5 | 3 (all new) |
| Envoy repository advisories | 3 | 0 |
| nginx.org advisories | 17 of the 37 listed for 2026 | 0 |
| HAProxy | not verifiable (see Limitations) | — |
| **Total after deduplication** | | **48** (52 before; 4 duplicates) |

Five Traefik repository advisories in the window have no CWE in the advisory and none from a CVE
record, so they fail rule 3. That exclusion comes from missing data, not from the advisories'
content.

This note is aggregate-only. The record-level lists (the 48 keys with their sources, and the five
rule-3 failures) are kept locally by the operator, outside the repository.

## Source queries

1. **GitHub-reviewed, npm and Go:** `gh api -X GET /advisories -f type=reviewed -f ecosystem={npm|go}
   -f severity={medium|high|critical} -f published=2026-09-01..2026-11-30 -f per_page=100 --paginate`
   (six queries; 1,284 rows, 1,283 unique GHSA IDs).
2. **Repository advisories:** `gh api -X GET /repos/{owner}/{repo}/security-advisories -f per_page=100
   --paginate`, keeping `state == published`, for `envoyproxy/envoy`, `traefik/traefik`,
   `caddyserver/caddy`, `haproxy/haproxy` and `nginx/nginx` (the last two returned none). Filtered by
   `published_at` and `severity`.
3. **nginx:** `https://nginx.org/en/security_advisories.html`, every item naming a `CVE-2026-*` ID (37).
4. **HAProxy:** `https://www.haproxy.org/`, searched for advisory, security and CVE links.
5. **CVE records:** `https://cveawg.mitre.org/api/cve/{id}` (CNA and ADP containers) for the 37 nginx
   CVEs, the 2 HAProxy CVEs, and the CWE fallback of rule 3 (39 lookups, no errors).

## Counting rules

- **Deduplication:** one record per advisory, keyed by its **CVE ID**, or by its **GHSA ID** if it
  has no CVE. A repository advisory and its global GitHub entry share a GHSA ID.
- **Publication date when sources differ:** each record is placed in or out of the window by
  **its own source's publication date**: the GitHub global `published_at` for source 1, the
  repository advisory's `published_at` for source 2, and the **CVE record's `datePublished`** for
  nginx, whose page gives no dates. An advisory that one source dates inside the window counts
  even if another source dates it outside; this probably explains the 9 Traefik advisories found
  only through the repository source.
- **Severity:** the source's own severity; for nginx, the CVSS `baseSeverity` in the CVE record.
- **CWE:** the advisory's CWE IDs; where it gives none, the CVE record's. None in either fails
  rule 3.

## Limitations

- **HAProxy could not be verified as a source.** It publishes no GitHub advisories and its site
  has no advisory index. The only security link points to a vendor blog post naming two CVEs
  (CVE-2026-26080, low; CVE-2026-26081, medium), both published 2026-07-20, outside the window.
  **Finding no HAProxy advisories here doesn't show that there were none.**
- **nginx was checked only through CVE records**, for dates, severities and CWEs.
- **The CWE requirement depends on data quality:** an advisory nobody tagged with a CWE drops out.
- **The allowlists are the operator's,** and a missing package or CWE changes the count.
- **Sources can revise records,** so a later retrieval may differ; the Freeze 2 snapshot is the one
  that counts.
- **Coverage:** a text search of `playbooks/` found none of these IDs cited; coverage itself is
  fixed only by the §6.7 check at Freeze 2.
