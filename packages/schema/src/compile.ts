/**
 * Compile step: read every YAML file under playbooks/, validate each against
 * PlaybookSchema, and emit kb-bundle.json (repo root + viewer public copy).
 *
 * Run with: `pnpm validate` (root) or `pnpm --filter @grimoire/schema validate`.
 * Exits non-zero on the first validation failure, printing readable errors.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';
import { z } from 'zod';
import { PlaybookSchema, SCHEMA_VERSION, type KbBundle, type Playbook } from './index.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
// packages/schema/src -> repo root
const REPO_ROOT = join(HERE, '..', '..', '..');
const PLAYBOOK_DIR = join(REPO_ROOT, 'playbooks');
const OUT_ROOT = join(REPO_ROOT, 'kb-bundle.json');
const OUT_VIEWER = join(REPO_ROOT, 'packages', 'viewer', 'public', 'kb-bundle.json');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.ya?ml$/i.test(entry.name)) out.push(full);
  }
  return out;
}

function main(): void {
  const files = walk(PLAYBOOK_DIR).sort();
  if (files.length === 0) {
    console.error(`✖ no playbooks found under ${relative(REPO_ROOT, PLAYBOOK_DIR)}/`);
    process.exit(1);
  }

  const playbooks: Playbook[] = [];
  const seenIds = new Map<string, string>();
  let failures = 0;

  for (const file of files) {
    const rel = relative(REPO_ROOT, file);
    let raw: unknown;
    try {
      raw = loadYaml(readFileSync(file, 'utf8'));
    } catch (err) {
      failures++;
      console.error(`✖ ${rel}\n  YAML parse error: ${(err as Error).message}\n`);
      continue;
    }

    const result = PlaybookSchema.safeParse(raw);
    if (!result.success) {
      failures++;
      console.error(`✖ ${rel}`);
      console.error(z.prettifyError(result.error).replace(/^/gm, '  '));
      console.error('');
      continue;
    }

    const pb = result.data;

    // cross-file: duplicate playbook ids
    const prior = seenIds.get(pb.id);
    if (prior) {
      failures++;
      console.error(`✖ ${rel}\n  duplicate playbook id '${pb.id}' (also in ${prior})\n`);
      continue;
    }
    seenIds.set(pb.id, rel);

    // schema_version drift is a warning, not a failure (loose v1)
    if (pb.schema_version !== SCHEMA_VERSION) {
      console.warn(
        `⚠ ${rel}: schema_version '${pb.schema_version}' != compiler '${SCHEMA_VERSION}'`,
      );
    }

    playbooks.push(pb);
    console.log(`✓ ${rel}  (${pb.steps.length} steps, ${pb.verified_against.provenance})`);
  }

  if (failures > 0) {
    console.error(`\n${failures} playbook(s) failed validation — bundle NOT written.`);
    process.exit(1);
  }

  const bundle: KbBundle = {
    schema_version: SCHEMA_VERSION,
    generated_at: new Date().toISOString(),
    count: playbooks.length,
    playbooks: playbooks.sort((a, b) => a.id.localeCompare(b.id)),
  };
  const json = `${JSON.stringify(bundle, null, 2)}\n`;

  writeFileSync(OUT_ROOT, json);
  mkdirSync(dirname(OUT_VIEWER), { recursive: true });
  writeFileSync(OUT_VIEWER, json);

  console.log(
    `\n✓ ${playbooks.length} playbook(s) valid → ${relative(REPO_ROOT, OUT_ROOT)} (+ viewer copy)`,
  );
}

main();
