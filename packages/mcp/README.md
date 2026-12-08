# loid-mcp

Agent-native offensive-security playbooks over a **local, read-only stdio MCP server**: no
network calls, no telemetry, no writes. Authorized testing only.

```json
{ "mcpServers": { "loid": { "command": "npx", "args": ["-y", "loid-mcp"] } } }
```

Claude Code: `claude mcp add loid -- npx -y loid-mcp`

## Tools

- `kb_search(query, raw_response?, limit?, include_textbook?)`: lexical search returning
  pointer rows. Pass an error page the server stack produced (a 404 for a path that does not
  exist, a 401 challenge, a 5xx or stack trace) as `raw_response`, as `{status, headers, body}`
  or a string; playbooks whose required signals it shows rank first. The app's own 200/403
  JSON rarely carries a fingerprint. Textbook playbooks (well-known techniques) are left out
  unless `include_textbook: true`; the reply's `textbook_hidden` says how many matched.
- `kb_match_surface(signals?, raw_response?, limit?)`: playbooks whose required surface
  signals are all observed, plus near misses with the signals still to confirm.
- `kb_get_playbook(id, format?)`: one playbook at a disclosure level (`preconditions_only`,
  `outline`, `payloads_only`, `full`).

The package ships its compiled playbooks (`dist/kb-bundle.json`). To serve your own, set
`LOID_BUNDLE=/path/to/kb-bundle.json`.

**Query log (opt-in, local only).** Set `LOID_QUERY_LOG=/path/to/queries.jsonl` and the
server appends one JSON line per tool call: the query or signals, the fingerprint rules that
fired, zero-hit and fingerprint-miss flags, and the playbooks returned. A `raw_response` is
reduced to its status, header names, a few stack-identifying header values and the first 300
characters of its body; credentials, cookies and other header values are never written.
Unset (the default), the server writes nothing. Not in 0.1.0 on npm yet.

## Optional hook for harness authors

```js
import { fingerprintResponse } from 'loid-mcp';
// on every HTTP response your agent's own tool receives:
const signals = fingerprintResponse({ status: 404, headers, body });
// → [{ signal: 'web.response.fingerprint.fastify', rule: 'fastify-default-404', confidence: 'high' }]
```

Passive only: it reads the response you pass in and sends nothing. Use it to attach
signals to tool results automatically, or feed them to `kb_match_surface`.

License: MIT.
