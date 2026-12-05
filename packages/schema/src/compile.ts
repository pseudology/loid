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

/**
 * Cross-file checks that a single-playbook schema pass cannot do:
 * handoff targets must exist, pass_vars must honor the external-var contract,
 * and cross-playbook handoff cycles are flagged (legal, but worth seeing).
 */
function crossChecks(playbooks: Playbook[]): { errors: string[]; warnings: string[] } {
  const byId = new Map(playbooks.map((p) => [p.id, p]));
  const errors: string[] = [];
  const warnings: string[] = [];
  const adj = new Map<string, Set<string>>();

  for (const pb of playbooks) {
    for (const s of pb.steps) {
      for (const h of s.pivots?.handoffs ?? []) {
        const where = `${pb.id}/${s.id} -(${h.on})-> ${h.target_playbook}`;
        const tgt = byId.get(h.target_playbook);
        if (!tgt) {
          errors.push(`${where}: target_playbook does not exist`);
          continue;
        }
        if (h.target_playbook === pb.id) {
          errors.push(`${where}: handoff points to its own playbook — use local pivots instead`);
        }
        (adj.get(pb.id) ?? adj.set(pb.id, new Set()).get(pb.id)!).add(h.target_playbook);

        for (const [src, dst] of Object.entries(h.pass_vars ?? {})) {
          if (!(pb.variables ?? []).some((v) => v.name === src)) {
            errors.push(`${where}: pass_vars source '${src}' is not a variable of ${pb.id}`);
          }
          const dstVar = (tgt.variables ?? []).find((v) => v.name === dst);
          if (!dstVar) {
            errors.push(`${where}: pass_vars target '${dst}' is not a variable of ${h.target_playbook}`);
          } else if (!dstVar.external) {
            errors.push(
              `${where}: pass_vars target '${dst}' must be external:true in ${h.target_playbook}`,
            );
          }
        }
      }
    }
  }

  // cycle detection over the handoff graph (warn only)
  const WHITE = 0, GREY = 1, BLACK = 2;
  const color = new Map<string, number>();
  const dfs = (node: string, path: string[]): void => {
    color.set(node, GREY);
    for (const next of adj.get(node) ?? []) {
      const c = color.get(next) ?? WHITE;
      if (c === GREY) {
        warnings.push(`handoff cycle: ${[...path, node, next].join(' -> ')}`);
      } else if (c === WHITE) {
        dfs(next, [...path, node]);
      }
    }
    color.set(node, BLACK);
  };
  for (const id of adj.keys()) if ((color.get(id) ?? WHITE) === WHITE) dfs(id, []);

  return { errors, warnings };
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

  // cross-file referential integrity (handoffs)
  const { errors, warnings } = crossChecks(playbooks);
  for (const w of warnings) console.warn(`⚠ ${w}`);
  if (errors.length > 0) {
    console.error('');
    for (const e of errors) console.error(`✖ ${e}`);
    console.error(`\n${errors.length} cross-playbook link error(s) — bundle NOT written.`);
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
