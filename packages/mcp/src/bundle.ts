import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KbBundle } from '@grimoire/schema';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Where the KB bundle is read from, first match wins:
 *   1. GRIMOIRE_BUNDLE (a path), to serve your own compiled playbooks
 *   2. kb-bundle.json next to this module (the published package ships it in dist/)
 *   3. the repo root (running from source: packages/mcp/src -> ../../..)
 */
export function resolveBundlePath(): string {
  const fromEnv = process.env.GRIMOIRE_BUNDLE;
  if (fromEnv) return fromEnv;
  const shipped = join(HERE, 'kb-bundle.json');
  if (existsSync(shipped)) return shipped;
  return join(HERE, '..', '..', '..', 'kb-bundle.json');
}

export const BUNDLE_PATH = resolveBundlePath();

export function loadBundle(path: string = BUNDLE_PATH): KbBundle {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as KbBundle;
  } catch (e) {
    throw new Error(
      `Could not read ${path}: run \`pnpm validate\` first, or set GRIMOIRE_BUNDLE.\n  (${(e as Error).message})`,
    );
  }
}
