/**
 * Dogfood harness — exercises the tool logic as the consuming agent would and
 * logs approximate token sizes, so we can see whether progressive disclosure
 * actually stays tight before we touch the payload schema.
 *
 * Token estimate: ceil(chars / 4) — the standard rough heuristic for English+JSON.
 * Run with: `pnpm --filter @grimoire/mcp dogfood`.
 */
import { loadBundle } from './bundle.ts';
import { kbSearch, kbGetPlaybook, kbMatchSurface } from './tools.ts';

const bundle = loadBundle();

function size(obj: unknown): { chars: number; tokens: number } {
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
  const chars = s.length;
  return { chars, tokens: Math.ceil(chars / 4) };
}

function line(label: string, obj: unknown): void {
  const { chars, tokens } = size(obj);
  console.log(`  ${label.padEnd(44)} ${String(tokens).padStart(6)} tok  (${chars} chars)`);
}

const rule = '─'.repeat(72);

console.log(`\n${rule}\n DOGFOOD · grimoire MCP · ${bundle.count} playbooks · est tokens = ceil(chars/4)\n${rule}`);

// ── 1. kb_search: does the pointer-row discipline hold? ────────────────────
console.log('\n[1] kb_search — pointer rows only\n');
const queries = [
  'jwt forge admin token',
  'blind ssrf out of band callback',
  'graphql rate limit bypass',
  'idor privilege escalation',
];
for (const q of queries) {
  const res = kbSearch(bundle, q, 5, undefined, { includeTextbook: true });
  const ids = res.rows.map((r) => `${r.id}(${r.confidence})`).join(', ');
  console.log(`  query: "${q}"`);
  console.log(`    -> ${res.count} rows: ${ids || '(none)'}`);
  line(`    response size`, res);
}

// Show the exact shape of one search response so we can eyeball the row width.
console.log('\n  sample kb_search response body:');
console.log(
  JSON.stringify(kbSearch(bundle, 'jwt forge admin token', 5, undefined, { includeTextbook: true }), null, 2).replace(/^/gm, '    '),
);

// ── 2. progressive disclosure on the biggest playbook ──────────────────────
const target = 'blind-ssrf-oast'; // 9 steps — our largest
console.log(`\n[2] kb_get_playbook("${target}", format) — disclosure levels\n`);
const pre = kbGetPlaybook(bundle, target, 'preconditions_only');
const out = kbGetPlaybook(bundle, target, 'outline');
const pay = kbGetPlaybook(bundle, target, 'payloads_only');
const full = kbGetPlaybook(bundle, target, 'full');
line('preconditions_only', pre);
line('outline', out);
line('payloads_only', pay);
line('full', full);

const fullT = size(full).tokens;
const pct = (o: unknown) => `${((size(o).tokens / fullT) * 100).toFixed(0)}%`;
console.log(
  `\n  disclosure ratios vs full:  preconditions ${pct(pre)}  ·  outline ${pct(out)}  ·  payloads ${pct(pay)}`,
);

// ── 3. the real comparison: structured path vs naive "load everything" ─────
console.log('\n[3] token budget — structured retrieval vs RAG-style dump\n');
const dumpAll = bundle.playbooks; // what wrapping all markdown/JSON in context looks like
const naive = size(dumpAll).tokens;

// Realistic agent path: one search, read preconditions of the top hit, then its payloads.
const search1 = kbSearch(bundle, 'blind ssrf out of band callback', 5, undefined, { includeTextbook: true });
const path =
  size(search1).tokens +
  size(kbGetPlaybook(bundle, target, 'preconditions_only')).tokens +
  size(kbGetPlaybook(bundle, target, 'payloads_only')).tokens;

line(`naive: all ${bundle.count} full playbooks in context`, dumpAll);
console.log(`  ${'structured: search + preconditions + payloads'.padEnd(44)} ${String(path).padStart(6)} tok`);
console.log(
  `\n  => structured path is ~${(path / naive * 100).toFixed(0)}% of the naive dump for ONE attack,\n     and stays flat as the corpus grows (the naive dump grows linearly).`,
);

// ── 4. kb_match_surface: signal-tree matching ─────────────────────────────
console.log('\n[4] kb_match_surface — signal-tree matching (ranked pointer rows)\n');
const surfaceQueries: string[][] = [
  ['auth.jwt'], // whole JWT family
  ['auth.jwt.header.kid'], // narrow to one JWT variant
  ['web.input.accepts_url', 'web.request.server_side_fetch_suspected'], // ssrf facts
  ['auth.session.established', 'api.object_reference.sequential'], // idor facts
  ['cloud.iam.role_assumable'], // nothing matches yet
];
for (const sigs of surfaceQueries) {
  const res = kbMatchSurface(bundle, sigs);
  const got = res.matched ? res.rows.map((r) => `${r.id}(${r.confidence})`).join(' > ') : res.message;
  const partial = res.partial_matches.map((p) => `${p.id}(-${p.missing_signals.length})`).join(', ');
  console.log(`  signals: [${sigs.join(', ')}]`);
  console.log(`    -> ${got}`);
  if (partial) console.log(`    partial (missing signals): ${partial}`);
  line('    response size', res);
}

// ── 5. cross-playbook handoff metadata cost ───────────────────────────────
console.log('\n[5] cross-playbook pointers — next_playbooks cost on outline / payloads_only\n');
for (const id of ['jwt-alg-none', 'jwt-kid-sqli']) {
  const ol = kbGetPlaybook(bundle, id, 'outline');
  const pl = kbGetPlaybook(bundle, id, 'payloads_only');
  const pointers = (JSON.stringify(ol).match(/"playbook_id"/g) ?? []).length;
  console.log(`  ${id}  (${pointers} outbound handoff pointer(s))`);
  line('    outline', ol);
  line('    payloads_only', pl);
}
const kidPay = kbGetPlaybook(bundle, 'jwt-kid-sqli', 'payloads_only') as {
  steps: Array<{ next_playbooks?: unknown }>;
};
const np = kidPay.steps.find((s) => s.next_playbooks)?.next_playbooks;
const npCount = Array.isArray(np) ? np.length : 0;
console.log(`\n  sample next_playbooks block (one step, ${npCount} pointer(s)):`);
console.log(JSON.stringify(np ?? null, null, 2).replace(/^/gm, '    '));
console.log(
  `  -> ${size(np).tokens} tokens for ${npCount} pointer(s) (~${Math.round(size(np).tokens / Math.max(1, npCount))}/pointer)`,
);

console.log(`\n${rule}\n`);
