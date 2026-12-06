/**
 * Library entry of @grimoire/mcp, for harness authors.
 *
 * fingerprintResponse() is the optional hook for AUTOMATIC passive extraction: call it on
 * each HTTP response your agent's own tool receives and attach the result (or feed it to
 * kbMatchSurface). It never sends a request; it only reads the response you pass in. The
 * Grimoire MCP server itself stays read-only and does not see your traffic.
 */
import type { ExtractedSignal, KbBundle, RawResponse } from '@grimoire/schema';
import { extractSignals, toRawResponse } from '@grimoire/schema';
import { loadBundle } from './bundle.ts';

export { kbSearch, kbGetPlaybook, kbMatchSurface } from './tools.ts';
export { loadBundle, resolveBundlePath } from './bundle.ts';

let cached: KbBundle | undefined;

/**
 * Signals a response shows, per the bundle's fingerprint rules (fingerprints.yaml).
 * `response`: {status, headers, body}, raw HTTP text, or an http tool's JSON string.
 */
export function fingerprintResponse(response: RawResponse | string, bundle?: KbBundle): ExtractedSignal[] {
  const kb = bundle ?? (cached ??= loadBundle());
  return extractSignals(kb.fingerprints ?? [], toRawResponse(response));
}
