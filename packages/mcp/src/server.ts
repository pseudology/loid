#!/usr/bin/env node
/**
 * loid — local read-only stdio MCP server.
 * Progressive-disclosure tools over kb-bundle.json. No telemetry and no network calls. It
 * writes nothing unless LOID_QUERY_LOG names a local file (opt-in, see querylog.ts).
 */
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadBundle } from './bundle.ts';
import { kbSearch, kbGetPlaybook, kbMatchSurface } from './tools.ts';
import { describeResponse, logCall, signalSummary } from './querylog.ts';

const bundle = loadBundle();

/**
 * Sent at initialize. Clients that defer MCP tools (Claude Code lists only their names until
 * the agent loads them) still show server instructions, so this is how an agent learns what
 * loid holds and when it helps. Facts only: what is here and when to look.
 */
const INSTRUCTIONS =
  'loid is a local, read-only knowledge base of attack playbooks for authorized security ' +
  'testing of web apps and APIs: proxy and gateway bypasses, parser differentials, cache ' +
  'deception, access-control bypasses, GraphQL, JWT, OAuth and recent framework CVEs. Most are ' +
  'verified against a vulnerable and a patched lab build. Each gives exact requests, success ' +
  'indicators and what to try next. When testing a target, pass an error page it returned ' +
  '(a 404 for a path that cannot exist, a 401 challenge, or a proxy or server error) to ' +
  'kb_search as raw_response: it fingerprints the stack and ranks matching playbooks first. ' +
  'Search it too when a check refuses you and you need other ways past it. Nothing is sent ' +
  'to the target.';

function build(): McpServer {
  const server = new McpServer(
    { name: 'loid', version: '0.1.1' },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'kb_search',
    {
      title: 'Search attack playbooks',
      description:
        'TIP: pass an error page the SERVER STACK generated as raw_response: a 404 for a path that ' +
        'does not exist, a 401 auth challenge, or a server/proxy error page (5xx, stack trace). ' +
        'Those carry the framework and proxy fingerprints. The application\'s own 200 or 403 JSON ' +
        '(e.g. {"error":"..."}) usually carries none; if you have not seen an error page yet, ' +
        'request a path that cannot exist and pass that response. Give {status, headers, body} or ' +
        'the raw text / JSON your HTTP tool returned. Passive fingerprint rules read it (nothing ' +
        'is sent to the target) and playbooks whose required signals it shows rank FIRST, tagged ' +
        'with fingerprint_match (signals, rules that fired, missing_signals to confirm). ' +
        'Otherwise a lexical search over the offensive-security KB. Well-known (textbook) ' +
        'techniques are left out unless include_textbook is true. Returns POINTER ROWS ONLY ' +
        '(id, title, one_line, surface_match, confidence). Use surface_match to judge ' +
        'whether a playbook applies to your target, then call kb_get_playbook for detail.',
      inputSchema: z.object({
        query: z.string().describe('search terms, e.g. "jwt forge admin" or "blind ssrf oast"'),
        raw_response: z
          .union([
            z.object({
              status: z.number().int().optional(),
              headers: z.record(z.string(), z.string()).optional(),
              body: z.string().optional(),
            }),
            z.string(),
          ])
          .optional()
          .describe(
            'an error page you observed, best a 404, a 401 challenge or a server/proxy error page ' +
              '(not the app\'s own 200/403 JSON): {status, headers, body}, or the raw HTTP text / tool JSON as a string',
          ),
        limit: z.number().int().positive().max(25).optional().describe('max rows (default 5)'),
        include_textbook: z
          .boolean()
          .optional()
          .describe('also list well-known textbook playbooks (JWT alg:none, IDOR, weak secrets...); default false'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, raw_response, limit, include_textbook }) => {
      const result = kbSearch(bundle, query, limit ?? 5, raw_response, { includeTextbook: include_textbook === true });
      logCall('kb_search', {
        query,
        include_textbook: include_textbook === true,
        raw_response: describeResponse(raw_response),
        ...signalSummary(result.extracted_signals),
        count: result.count,
        zero_hit: result.count === 0,
        textbook_hidden: result.textbook_hidden ?? 0,
        top: result.rows.map((r) => ({ id: r.id, confidence: r.confidence, fingerprint: r.fingerprint_match !== undefined })),
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'kb_get_playbook',
    {
      title: 'Get one playbook',
      description:
        'Fetch a single playbook by id at a disclosure level (cheapest first): ' +
        '"preconditions_only" (target + surface signals + variable names — is it applicable, what do I need); ' +
        '"outline" (step intents + pivots, the attack shape, no payloads); ' +
        '"payloads_only" (everything needed to act: every step in order with payloads, dataflow, ' +
        'success indicators, async wait cues, notes and pivots; injection-risk payloads base64-fenced); ' +
        '"full" (everything, plus descriptive metadata). ' +
        'next_playbooks: a handoff runs after the step\'s local branch for the same outcome ' +
        '(after_local) reaches a terminal step; pass_vars maps {from: this playbook\'s variable, ' +
        'to: the next playbook\'s variable}.',
      inputSchema: z.object({
        id: z.string().describe('playbook id from kb_search, e.g. "blind-ssrf-oast"'),
        format: z
          .enum(['preconditions_only', 'outline', 'payloads_only', 'full'])
          .optional()
          .describe('disclosure level, cheapest first (default "full")'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id, format }) => {
      const result = kbGetPlaybook(bundle, id, format ?? 'full');
      logCall('kb_get_playbook', { id, format: format ?? 'full', found: !('error' in result) });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'kb_match_surface',
    {
      title: 'Match observed surface to playbooks',
      description:
        'Given OBSERVED surface signals from your target and/or a RAW HTTP RESPONSE you received, ' +
        'return the playbooks whose required surface is FULLY satisfied (every required signal ' +
        'observed). Signals are hierarchical facts or dotted prefixes, e.g. ["auth.jwt"] for the ' +
        'JWT family or ["auth.jwt.header.kid"] to narrow; a namespace hints but does not confirm a ' +
        'leaf. raw_response: paste a response you already got (status, headers, body), especially ' +
        'a 404, an error page or a login/token response; passive fingerprint rules extract the ' +
        'signals it shows (server framework, JWT header fields, GraphQL, verbose errors) and the ' +
        'reply lists them in extracted_signals. Nothing is sent to the target. Ranked ' +
        'lab_verified-first, then by specificity. Pointer rows only. Near misses come back in ' +
        'partial_matches with the missing_signals to probe next.',
      inputSchema: z.object({
        signals: z
          .array(z.string())
          .optional()
          .describe('observed surface signals or dotted prefixes'),
        raw_response: z
          .union([
            z.object({
              status: z.number().int().optional(),
              headers: z.record(z.string(), z.string()).optional(),
              body: z.string().optional(),
            }),
            z.string(),
          ])
          .optional()
          .describe('a raw HTTP response you observed ({status, headers, body} or raw text / tool JSON); its signals are extracted and merged'),
        limit: z.number().int().positive().max(25).optional().describe('max rows (default 10)'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ signals, raw_response, limit }) => {
      if (!signals?.length && !raw_response) {
        logCall('kb_match_surface', { signals: [], raw_response: undefined, error: 'no input' });
        return {
          content: [{ type: 'text', text: 'provide signals, raw_response, or both' }],
          isError: true,
        };
      }
      const result = kbMatchSurface(bundle, signals ?? [], limit ?? 10, raw_response);
      logCall('kb_match_surface', {
        signals: signals ?? [],
        raw_response: describeResponse(raw_response),
        ...signalSummary(result.extracted_signals),
        matched: result.matched,
        zero_hit: result.matched === 0 && result.partial_matches.length === 0,
        top: result.rows.map((r) => ({ id: r.id, confidence: r.confidence })),
        partial: result.partial_matches.map((r) => ({ id: r.id, missing: r.missing_signals })),
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  return server;
}

serveStdio(() => build());
