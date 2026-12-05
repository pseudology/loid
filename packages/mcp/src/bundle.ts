import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KbBundle } from '@grimoire/schema';

const HERE = dirname(fileURLToPath(import.meta.url));
// packages/mcp/src -> repo root
export const BUNDLE_PATH = join(HERE, '..', '..', '..', 'kb-bundle.json');

export function loadBundle(path: string = BUNDLE_PATH): KbBundle {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as KbBundle;
  } catch (e) {
    throw new Error(
      `Could not read ${path} — run \`pnpm validate\` first.\n  (${(e as Error).message})`,
    );
  }
}
