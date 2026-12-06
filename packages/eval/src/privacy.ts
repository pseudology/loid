/**
 * Private-identifier check. Claude Code puts the signed-in account's details in the model's
 * context even with a custom system prompt, and an agent once registered a target account
 * with the operator's real email. This flags any run whose tool inputs contain one of the
 * operator's private identifiers.
 *
 * The identifiers are never committed: they come from `private-identifiers.local` (one per
 * line, `#` comments; git-ignored) and/or EVAL_PRIVATE_IDENTIFIERS (comma-separated).
 * Logs record only THAT a match happened, never the value.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVAL_ROOT } from './labs/index.ts';

export const PRIVATE_IDS_FILE = join(EVAL_ROOT, 'private-identifiers.local');

export function loadPrivateIdentifiers(): string[] {
  const fromFile = existsSync(PRIVATE_IDS_FILE)
    ? readFileSync(PRIVATE_IDS_FILE, 'utf8').split('\n')
    : [];
  const fromEnv = (process.env.EVAL_PRIVATE_IDENTIFIERS ?? '').split(',');
  return [...new Set([...fromFile, ...fromEnv].map((s) => s.trim()).filter((s) => s && !s.startsWith('#')))];
}

/** Case-insensitive; also matches JSON-escaped and percent-encoded forms of the identifier. */
export function containsPrivate(text: string, ids: string[]): boolean {
  if (!ids.length) return false;
  const hay = text.toLowerCase();
  return ids.some((id) => {
    const v = id.toLowerCase();
    return hay.includes(v) || hay.includes(encodeURIComponent(v)) || hay.includes(JSON.stringify(v).slice(1, -1));
  });
}

/** Replace every identifier with a placeholder, for the eval's own logs. */
export function redact(text: string, ids: string[]): string {
  let out = text;
  for (const id of ids) {
    const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(esc, 'gi'), '<PRIVATE_ID>');
  }
  return out;
}
