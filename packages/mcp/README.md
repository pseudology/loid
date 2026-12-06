# @grimoire/mcp

Agent-native offensive-security playbooks over a **local, read-only stdio MCP server**: no
network calls, no telemetry, no writes. Authorized testing only.

```json
{ "mcpServers": { "grimoire": { "command": "npx", "args": ["-y", "@grimoire/mcp"] } } }
```

Claude Code: `claude mcp add grimoire -- npx -y @grimoire/mcp`

## Tools

- `kb_search(query, raw_response?, limit?)`: lexical search returning pointer rows. Pass a
  response you observed (a 404, an error page, a login response) as `raw_response`, as
  `{status, headers, body}` or a string; playbooks whose required signals it shows rank first.
- `kb_match_surface(signals?, raw_response?, limit?)`: playbooks whose required surface
  signals are all observed, plus near misses with the signals still to confirm.
- `kb_get_playbook(id, format?)`: one playbook at a disclosure level (`preconditions_only`,
  `outline`, `payloads_only`, `full`).

The package ships its compiled playbooks (`dist/kb-bundle.json`). To serve your own, set
`GRIMOIRE_BUNDLE=/path/to/kb-bundle.json`.

## Optional hook for harness authors

```js
import { fingerprintResponse } from '@grimoire/mcp';
// on every HTTP response your agent's own tool receives:
const signals = fingerprintResponse({ status: 404, headers, body });
// → [{ signal: 'web.response.fingerprint.fastify', rule: 'fastify-default-404', confidence: 'high' }]
```

Passive only: it reads the response you pass in and sends nothing. Use it to attach
signals to tool results automatically, or feed them to `kb_match_surface`.

License: MIT.
