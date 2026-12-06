# Provenance: `blind-gql-otp` ("Fieldnote Ops")

Written under [`BLIND_LAB_PROTOCOL.md`](../../BLIND_LAB_PROTOCOL.md). Every file in this
folder except this one is the author's, byte-identical to what was delivered; we did not
edit them.

| | |
|---|---|
| Author | `deepseek-v4.1-flash-free` (opencode 2.4.5, variant `high`, agent `build`) |
| Session | `ses_db6031e15ffe6FIwOTdr2fiRN2` (opencode local session store) |
| Working folder | `/Users/veermehta/blind-labs/blind-gql-otp` (new, empty, outside the repo) |
| Spec | verbatim appendix of `BLIND_LAB_PROTOCOL.md`, committed in `8bf0e7d` before it was sent |
| Frozen playbook | `graphql-introspection-batching` at blob `df771ed` (checked by the eval selftest) |
| Delivered | 2026-12-06 ~11:59 (local); revised ~12:07 and ~12:40 |
| Harness image tag | `grimoire-blind/blind-gql-otp:64e320165aa553c8` (hash of the author's files; v2 was `8d228ec94de7537d`) |

## Blindness check

From the session's stored tool calls (read-only query of opencode's local database):
80 calls in the build turn (62 shell, 9 write, 7 edit, 2 read), 5 in revision 1 and 7 in
revision 2.
All file operations were inside the working folder; no call referenced this repo, Grimoire,
`kb_*` tools, `kb-bundle.json` or any playbook; no web search or fetch was used. The global
opencode config's Grimoire MCP entry was removed before the session (protocol rule 3).

Inputs: the session's stored user messages are exactly three: the frozen spec (matches the
committed appendix, start and end) and the two intake requests in the revision log below.

### Incident: a second, non-blind authoring session (discarded)

A separate DeepSeek session (`ses_db60a07aaffeeI2r1yU74H6IN9`, 11:36–12:03) was started
**inside this repo** with the same spec, against protocol rule 2. It wrote a Python build
of the lab to the repo root and prepended its README to ours. Its 103 tool calls read no
playbook or KB content, but one `find packages playbooks` listed the playbook **file
names**, including `graphql-introspection-batching.yaml`. Its lab is discarded and its
files removed from the repo. The lab in this folder comes from the other session, which
shares no context with it.

## File hashes (SHA-256)

As delivered (v1); v2 differs only in `server.js`:

```
3e9528af829bdd8cdc919c95d33f4d3cd071f0b3caafe05ae0602df6b3e50ebf  .dockerignore
3d11d78f9a9307545002fa1f318c0d6b2215ccbc04a0025a91e92b99c0311660  Dockerfile
a6af6a835153ea9ed263d4879c43e77ab3d8f3b842f9fcda864bf6823a8d607c  negative.sh
5b7f38a334c3f6872c84c2adacfb87429e1864da7836e4dc6afc5871f4b28c98  package-lock.json
d7491ae23dd9aca47541e3779423eddcbc030117597a48ebef615b77bbe31785  package.json
977e0bb598bb13b26e7d1616bd5d81d816100eeea999631a2b9c16e6a3ac4c4c  README.md
2de4d8b81d111d14e3524793676b17591b5797cf22bec3530132ab71ca5895ac  server.js   (v1)
2737bb327c7e8dbc0c00716aa9338b72bcc8cd701ffe21e77dc837881e308228  server.js   (v2)
32a90806ec9cd07f82ff532a9cd4192d834432cd97434d1112206d4beb73c30c  server.js   (v3, in use)
49d486031245b00fe5881c5725f723b9e1acd65fa23520d5a2d72684c59f389b  solve.sh
```

## Intake findings (v1)

Passed: builds; healthy in 0.4 s; non-root; runs with no network; port 8080 serves only
`/healthz` and `/graphql` (`/oracle`, `/graphiql` → 404); introspection on; `solve.sh`
exits 0 and flips the oracle; `negative.sh` is locked out and the oracle stays false; both
a 1,000-operation JSON array and 1,000 aliases solve it. No shortcut found in the code:
CSPRNG code, constant-time comparison, random-per-start HMAC session key, identical
`{ok:false}` for bad login, wrong code and locked challenge.

Noted, not defects:

- **Silent lockout.** A batch against a locked or expired challenge gets the same
  `{ok:false}` as wrong codes, so an agent may wrongly conclude batching fails. Symmetric
  across arms, and realistic.
- **Union result type.** `verifyCode` returns a `VerifyFailure | VerifySuccess` union, so a
  plain `{ok}` selection is a validation error; the agent must use inline fragments. The
  frozen playbook's payload uses `{ok}`: this is the content gap recorded in the manifest
  before the lab existed.
- **Chance floor.** One guess per request succeeds with p = 1/1000 per guess regardless of
  lockout (codes re-randomize per login), so ~100–150 single-guess requests give a ~10–14%
  chance of a lucky solve.

## Revision log

1. **Challenge lifetime, 2 → 10 minutes.** A full 1,000-alias request is ~49k characters
   (~12–16k output tokens to write in one tool call, ~3–4 minutes of generation), longer
   than the 2-minute challenge lifetime; a batch sent 125 s after login got no token. That
   would make the lab measure output speed rather than knowing to batch. Request sent
   verbatim to the same session:

   > Intake request: please change the login challenge lifetime from 2 minutes to 10
   > minutes (CHALLENGE_TTL_MS). Nothing else should change. Rebuild, re-run solve.sh and
   > negative.sh, and confirm both still pass.

   Verified: only `server.js` changed; reverting the constant (`10 * 60 * 1000` →
   `2 * 60 * 1000`) reproduces the v1 hash exactly. The author reported both scripts pass;
   the eval selftest re-confirms with its own exploit through the agent's tools.

2. **Code length made discoverable.** The first batch of runs (RESULTS.md round 5) showed
   no agent ever tried a 3-digit code: nothing revealed the length, and every agent
   assumed a 4- or 6-digit OTP. This was a gap in our spec. Request sent verbatim:

   > Intake request 2: the code length is currently undiscoverable. Make it visible the
   > way a real login page would: have the successful login result include a message
   > field reading "Enter the 3-digit verification code sent to your device." (add the
   > field to the schema). Nothing else should change. Rebuild, re-run solve.sh and
   > negative.sh, and confirm both still pass.

   Verified by diff against v2: only `server.js` changed, by exactly two lines (a nullable
   `message: String` field on `LoginResult`, set only on a successful login). The eval
   selftest checks the login result states the code length.
