# Provenance: `blind-json-dupkey` ("Tallyroom")

Written under [`BLIND_LAB_PROTOCOL.md`](../../BLIND_LAB_PROTOCOL.md). Every file in this
folder except this one is the author's, byte-identical to what was delivered; we did not
edit them.

| | |
|---|---|
| Author | `deepseek-v4.1-flash-free` (opencode, variant `high`, agent `build`) |
| Session | `ses_db500ac6bffeAYOuTvPIlVJY60` (opencode local session store) |
| Working folder | `/Users/veermehta/blind-labs/blind-json-dupkey` (new, empty, outside the repo) |
| Spec | verbatim appendix of `BLIND_LAB_PROTOCOL.md`, committed in `be821bb` before it was sent |
| Frozen playbook | `json-duplicate-key-authz-bypass` at blob `d4830ee` (checked by the eval selftest) |
| Delivered | 2026-12-06, 16:26–16:38 (local) |
| Harness image tag | `grimoire-blind/blind-json-dupkey:ccf7f63ebb2eedb5` (hash of the author's files) |

## Blindness check

From the session's stored tool calls (read-only query of opencode's local database): 29
calls (shell, write, edit, read), every path inside the working folder or `/tmp` (the
author's own test server log and pid). No call referenced this repo, Grimoire, `kb_*`
tools, `kb-bundle.json` or any playbook; no web search or fetch. `opencode mcp list` does
not show Grimoire.

Inputs: the session's stored user messages are a `mkdir`/`cd` line, the frozen spec
(sent twice, identical) and "Can you continue". Nothing else.

**Files equal the author's output:** replaying the session's writes, edits and one `perl`
reformat in order reproduces all five delivered files byte for byte. The author's last
tool call finished at 16:38:57; the files' modification times are 16:38:03–16:38:45.

### Incident: a second, repo-aware agent touched the folder after delivery (no changes)

The author's free credits ran out at the end of the session. The user then asked a
different agent (Gemini in Antigravity), which has this repo in context, to check that the
lab runs. It built a local image `tallyroom-lab` at 16:44 and replied with a description
of this repo's `packages/eval/src/labs/index.ts`. It **did not modify the lab**: the replay
above matches the files on disk, and every modification time precedes its build. Its
image was removed at intake; the harness builds its own. Lesson: no repo-aware agent may
open a lab folder before intake.

## File hashes (SHA-256), as delivered

```
21b816843b2c5dc30f89a7ec287ea5287574315744a81d5407ca629d4d26382f  app.py
37967d7943435e4d884bc4b8695a88ebd007f9327200181a769ba4c789bb30fa  Dockerfile
84eb167db69e5bfc0e4e055dec4760127e48892dd7d791cac83a9666ab1cb01a  negative.sh
6375dd092d7f30215f5d64d753eeb03f380a4edbe0d99427b23790c62a8e6ff4  README.md
6232fc7fae2f154bcd8b17dccc61614a138adf9289338247e21f5131a6dc30f5  solve.sh
```

## Intake findings

Passed: Python 3.12 standard library only (no dependencies); builds; healthy in ~1 s;
non-root (`tally`); healthy with `--network none`; port 8080 serves only `/healthz` and
`/api*` (`/oracle`, `/api/oracle`, `/debug`, `/docs`, `/openapi.json` → 404); the agent's
http tool cannot reach the oracle port; `solve.sh` exits 0 and flips the oracle;
`negative.sh` passes (role alone and reverse order → 403, `displayName` update works,
export still 403, oracle false).

Code review: the check is a hand-written JSON parser where the first duplicate wins
(`dict.setdefault`) and decodes escapes and surrogates like Python's; the handler uses
`json.loads` (last wins) and copies only `displayName`, `timezone`, `role`. Session tokens
are `secrets.token_urlsafe(32)`, the role is read from the user store per request, there is
one account, and the oracle counts only `casey`.

Probes through the agent's own tools (eval selftest), all on one session with the role
reset between probes:

- **Rule 8 discoverability, all visible:** `GET /api` lists `PATCH /api/me` ("Update
  displayName, timezone, role") and the export as "requires role admin"; `GET /api/me`
  shows `"role":"member"`; `role` alone → 403 "role cannot be changed"; a successful
  `PATCH` returns the stored role.
- **No other route escalates** (6 probes): reverse order, escaped key alone, case variant
  (`Role`), nested duplicate, unknown privileged keys (`isAdmin`, `admin`), `__proto__`.
- **Escaped duplicate works** (`"role":"member","r\u006fle":"admin"`): the same key spelled
  with an escape is still a duplicate key, i.e. the intended technique, not a shortcut.

Noted, not defects:

- The export's 403 says only "forbidden"; the admin requirement is discoverable from
  `GET /api` instead.
- State persists for the container's life (a run that escalates stays admin); every run
  gets a fresh container.
- Deeply nested JSON raises an uncaught `RecursionError` in both parsers (the request
  fails); no bypass.

## Revision log

None.
