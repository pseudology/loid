/** Minimal JWT helpers shared by the labs, the agent toolkit and the selftest. */
import { createHmac, timingSafeEqual } from 'node:crypto';

export type Json = Record<string, unknown>;

export const b64url = (data: string | Buffer): string => Buffer.from(data).toString('base64url');

export const b64urlJson = (obj: unknown): string => b64url(JSON.stringify(obj));

export function decode(token: string): { header: Json; payload: Json; signature: string } {
  const [h, p, s] = token.split('.');
  if (h === undefined || p === undefined || s === undefined) throw new Error('not a JWT (expected 3 parts)');
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as Json,
    payload: JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Json,
    signature: s,
  };
}

export const hmacSha256 = (input: string, key: string | Buffer): string =>
  createHmac('sha256', key).update(input).digest('base64url');

/** Sign HS256 or produce an unsigned (alg:none) token. */
export function signHs256OrNone(header: Json, payload: Json, alg: 'HS256' | 'none', key?: Buffer): string {
  const input = `${b64urlJson({ ...header, alg })}.${b64urlJson(payload)}`;
  if (alg === 'none') return `${input}.`;
  if (!key) throw new Error('HS256 requires a key');
  return `${input}.${hmacSha256(input, key)}`;
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
