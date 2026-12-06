/**
 * Passive fingerprint rules (fingerprints.yaml): declarative matchers that turn a raw HTTP
 * response an agent has already observed into canonical surface signals from signals.yaml.
 *
 * A rule matches when EVERY condition it declares matches (AND):
 *   status      one status code or a list
 *   headers     header name (case-insensitive) -> regex on its value (case-insensitive)
 *   body        regex on the body (dotAll; case-sensitive unless body_ignore_case)
 *   jwt_header  decoded header field -> regex, true when ANY JWT found in the headers or
 *               body has a header whose fields all match (object values are JSON-encoded)
 *
 * Passive only: nothing here sends a request. Inputs are capped (body 100k characters,
 * header values 8k, 20 JWTs) to bound regex cost on agent-supplied text.
 */
import { z } from 'zod';

const signalKey = z
  .string()
  .regex(/^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/, 'signal keys need at least two dotted segments');

const regexString = z.string().min(1);

export const FingerprintRuleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'rule ids are kebab-case'),
    description: z.string().min(1),
    match: z
      .object({
        status: z.union([z.number().int(), z.array(z.number().int()).min(1)]).optional(),
        headers: z.record(z.string().min(1), regexString).optional(),
        body: regexString.optional(),
        body_ignore_case: z.boolean().optional(),
        jwt_header: z.record(z.string().min(1), regexString).optional(),
      })
      .strict()
      .refine(
        (m) => m.status !== undefined || m.headers !== undefined || m.body !== undefined || m.jwt_header !== undefined,
        'a rule needs at least one of status, headers, body or jwt_header',
      ),
    emits: z.array(signalKey).min(1),
    confidence: z.enum(['high', 'medium', 'low']),
  })
  .strict();

export const FingerprintFileSchema = z
  .object({
    fingerprint_version: z.number().int().positive(),
    rules: z.array(FingerprintRuleSchema).min(1),
  })
  .strict();

export type FingerprintRule = z.infer<typeof FingerprintRuleSchema>;

export interface RawResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}

export interface ExtractedSignal {
  signal: string;
  /** the fingerprint rule that produced it */
  rule: string;
  confidence: 'high' | 'medium' | 'low';
}

const MAX_BODY = 100_000;
const MAX_HEADER = 8_000;
const MAX_JWTS = 20;
const JWT_RE = /eyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

/** Compile a rule's regexes; throws with the rule id on an invalid pattern. */
export function compileRule(rule: FingerprintRule): (r: NormalizedResponse) => boolean {
  const re = (src: string, flags: string, where: string): RegExp => {
    try {
      return new RegExp(src, flags);
    } catch (err) {
      throw new Error(`fingerprint '${rule.id}': invalid regex in ${where}: ${(err as Error).message}`);
    }
  };
  const m = rule.match;
  const statuses = m.status === undefined ? undefined : Array.isArray(m.status) ? m.status : [m.status];
  const headers = Object.entries(m.headers ?? {}).map(([k, v]) => [k.toLowerCase(), re(v, 'i', `headers.${k}`)] as const);
  const body = m.body === undefined ? undefined : re(m.body, m.body_ignore_case ? 'is' : 's', 'body');
  const jwt = Object.entries(m.jwt_header ?? {}).map(([k, v]) => [k, re(v, '', `jwt_header.${k}`)] as const);

  return (r) => {
    if (statuses && (r.status === undefined || !statuses.includes(r.status))) return false;
    for (const [name, pattern] of headers) {
      const value = r.headers[name];
      if (value === undefined || !pattern.test(value)) return false;
    }
    if (body && !body.test(r.body)) return false;
    if (jwt.length) {
      const hit = r.jwtHeaders.some((h) =>
        jwt.every(([field, pattern]) => {
          const v = h[field];
          if (v === undefined) return false;
          return pattern.test(typeof v === 'string' ? v : JSON.stringify(v));
        }),
      );
      if (!hit) return false;
    }
    return true;
  };
}

export interface NormalizedResponse {
  status?: number;
  headers: Record<string, string>;
  body: string;
  jwtHeaders: Array<Record<string, unknown>>;
}

/** Lower-case header names, cap sizes, and decode the headers of any JWTs present. */
export function normalizeResponse(raw: RawResponse): NormalizedResponse {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.headers ?? {})) headers[k.toLowerCase()] = String(v).slice(0, MAX_HEADER);
  const body = (raw.body ?? '').slice(0, MAX_BODY);
  const jwtHeaders: Array<Record<string, unknown>> = [];
  const haystack = [...Object.values(headers), body].join('\n');
  for (const tok of haystack.match(JWT_RE)?.slice(0, MAX_JWTS) ?? []) {
    try {
      const h = JSON.parse(Buffer.from(tok.split('.')[0]!, 'base64url').toString('utf8')) as unknown;
      if (h && typeof h === 'object' && !Array.isArray(h)) jwtHeaders.push(h as Record<string, unknown>);
    } catch {
      /* not a JWT after all */
    }
  }
  return { status: raw.status, headers, body, jwtHeaders };
}

/** Run every rule against one raw response; each signal is reported once (first rule wins). */
export function extractSignals(rules: FingerprintRule[], raw: RawResponse): ExtractedSignal[] {
  const r = normalizeResponse(raw);
  const out = new Map<string, ExtractedSignal>();
  for (const rule of rules) {
    if (!compileRule(rule)(r)) continue;
    for (const signal of rule.emits) {
      if (!out.has(signal)) out.set(signal, { signal, rule: rule.id, confidence: rule.confidence });
    }
  }
  return [...out.values()];
}

/**
 * Validation for `pnpm validate`: unique ids, compilable regexes, and every emitted signal a
 * registered LEAF (a namespace or unknown signal is an error, so no fingerprint can emit a
 * signal the playbooks and matcher do not know). Returns readable errors; empty = valid.
 */
export function checkFingerprints(
  rules: FingerprintRule[],
  registeredLeaves: Set<string>,
  explain: (signal: string) => string = () => 'not a registered leaf in signals.yaml',
): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const rule of rules) {
    if (seen.has(rule.id)) errors.push(`fingerprint '${rule.id}': duplicate rule id`);
    seen.add(rule.id);
    try {
      compileRule(rule);
    } catch (err) {
      errors.push((err as Error).message);
    }
    for (const sig of rule.emits) {
      if (!registeredLeaves.has(sig)) errors.push(`fingerprint '${rule.id}': emits '${sig}' (${explain(sig)})`);
    }
  }
  return errors;
}

/**
 * Accept a raw response however the agent has it: an object { status, headers, body }, the
 * JSON its http tool returned ({"status":404,"headers":{...},"body":"..."}), raw HTTP text
 * ("HTTP/1.1 404 Not Found\r\nheader: v\r\n\r\nbody"), or just a body.
 */
export function toRawResponse(input: RawResponse | string): RawResponse {
  if (typeof input !== 'string') return input;
  const text = input.trim();
  if (text.startsWith('{')) {
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      if (typeof j.status === 'number' && ('body' in j || 'headers' in j)) {
        const headers: Record<string, string> = {};
        if (j.headers && typeof j.headers === 'object') {
          for (const [k, v] of Object.entries(j.headers as Record<string, unknown>)) headers[k] = String(v);
        }
        return { status: j.status, headers, body: typeof j.body === 'string' ? j.body : JSON.stringify(j.body ?? '') };
      }
    } catch {
      /* not the tool's JSON shape: treat as a body below */
    }
  }
  const http = /^HTTP\/\d(?:\.\d)?\s+(\d{3})[^\n]*\n/.exec(text);
  if (http) {
    const rest = text.slice(http[0].length);
    const split = rest.search(/\r?\n\r?\n/);
    const head = split === -1 ? rest : rest.slice(0, split);
    const body = split === -1 ? '' : rest.slice(split).replace(/^\r?\n\r?\n/, '');
    const headers: Record<string, string> = {};
    for (const line of head.split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    return { status: Number(http[1]), headers, body };
  }
  return { body: text };
}
