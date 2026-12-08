/**
 * Opt-in query log, for studying how an agent uses loid on a real target.
 *
 * Off unless LOID_QUERY_LOG names a file. Then each tool call appends one JSON line to it, on
 * this machine only: nothing is ever sent anywhere, and with the variable unset the server
 * writes nothing at all.
 *
 * A raw_response from a real target can hold secrets, so it is reduced to what explains a
 * fingerprint hit or miss: the status, the header NAMES, the values of a few stack-identifying
 * headers, and the body's length plus its first BODY_EXCERPT characters. Authorization,
 * cookies and other header values are never written.
 */
import { appendFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { toRawResponse, type ExtractedSignal, type RawResponse } from '@loid/schema';

const PATH = process.env.LOID_QUERY_LOG?.trim() || undefined;
const SESSION = randomBytes(4).toString('hex');
const BODY_EXCERPT = 300;
/** headers whose values identify the stack (what fingerprint rules read), never credentials */
const STACK_HEADERS = new Set([
  'server', 'x-powered-by', 'via', 'x-cache', 'x-served-by', 'age', 'content-type',
  'www-authenticate', 'x-aspnet-version', 'x-runtime', 'x-envoy-upstream-service-time',
]);

let warned = false;

export const queryLogEnabled = PATH !== undefined;

export function logCall(tool: string, entry: Record<string, unknown>): void {
  if (!PATH) return;
  try {
    appendFileSync(PATH, JSON.stringify({ ts: new Date().toISOString(), session: SESSION, tool, ...entry }) + '\n');
  } catch (e) {
    // never let logging break a tool call; say so once on stderr (stdout is the MCP channel)
    if (!warned) process.stderr.write(`loid: cannot write LOID_QUERY_LOG (${(e as Error).message})\n`);
    warned = true;
  }
}

/** What is kept of a raw_response: enough to explain a fingerprint miss, no secrets. */
export function describeResponse(input: RawResponse | string | undefined): Record<string, unknown> | undefined {
  if (input === undefined) return undefined;
  let r: RawResponse;
  try {
    r = toRawResponse(input);
  } catch {
    return { unparsed: true, length: typeof input === 'string' ? input.length : undefined };
  }
  const headers = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const body = r.body ?? '';
  return {
    form: typeof input === 'string' ? 'string' : 'object',
    status: r.status,
    header_names: Object.keys(headers).sort(),
    stack_headers: Object.fromEntries(Object.entries(headers).filter(([k]) => STACK_HEADERS.has(k))),
    body_length: body.length,
    body_excerpt: body.slice(0, BODY_EXCERPT),
  };
}

export function signalSummary(extracted: ExtractedSignal[] | undefined): Record<string, unknown> {
  if (extracted === undefined) return {};
  return {
    extracted_signals: extracted.map((s) => s.signal),
    fingerprint_rules: [...new Set(extracted.map((s) => s.rule))],
    fingerprint_miss: extracted.length === 0,
  };
}
