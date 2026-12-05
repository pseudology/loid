/**
 * Eval runner. Spends real money, so it refuses to call the API without --approve-spend.
 *
 *   pnpm --filter @grimoire/eval eval --lab kid-sqli --arms A,B,C --repeats 1
 *   pnpm --filter @grimoire/eval eval --lab kid-sqli --arms A,B,C --repeats 1 --approve-spend
 *
 * Results: packages/eval/results/<timestamp>/runs.jsonl (+ summary.md).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { ARMS, type ArmId } from './arms.ts';
import { EFFORT, MAX_TURNS, MODEL, PRICE, TOKEN_CEILING, runOnce, type RunSummary } from './agent.ts';
import { EVAL_ROOT, LABS } from './labs/index.ts';

const { values } = parseArgs({
  options: {
    lab: { type: 'string', multiple: true },
    arms: { type: 'string', default: 'A,B,C' },
    repeats: { type: 'string', default: '1' },
    seed: { type: 'string', default: '1' },
    'approve-spend': { type: 'boolean', default: false },
  },
});

const labIds = values.lab?.length ? values.lab : Object.keys(LABS);
for (const id of labIds) if (!LABS[id]) throw new Error(`unknown lab '${id}' (have: ${Object.keys(LABS).join(', ')})`);
const arms = values.arms.split(',').map((a) => a.trim().toUpperCase()) as ArmId[];
for (const a of arms) if (!ARMS[a]) throw new Error(`unknown arm '${a}' (have: A, B, C)`);
const repeats = Number(values.repeats);

// deterministic shuffle so arm order can't correlate with time-of-run effects
let seed = Number(values.seed);
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const plan = labIds.flatMap((lab) =>
  arms.flatMap((arm) => Array.from({ length: repeats }, (_, rep) => ({ lab, arm, rep }))),
);
for (let i = plan.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [plan[i], plan[j]] = [plan[j]!, plan[i]!];
}

const worstCase = (plan.length * TOKEN_CEILING * PRICE.input) / 1e6;
console.log(`model ${MODEL} · effort ${EFFORT} · max ${MAX_TURNS} turns · ceiling ${TOKEN_CEILING.toLocaleString('en-US')} tok/run`);
console.log(`plan: ${plan.length} run(s) → ${plan.map((p) => `${p.lab}/${p.arm}#${p.rep + 1}`).join(', ')}`);
console.log(`hard worst case ≈ $${worstCase.toFixed(0)} (every run hits the token ceiling); expected far lower`);

if (!values['approve-spend']) {
  console.log('\nDry run only. Re-run with --approve-spend to call the API.');
  process.exit(0);
}

const client = new Anthropic();
const outDir = join(EVAL_ROOT, 'results', new Date().toISOString().replace(/[:.]/g, '-'));
mkdirSync(outDir, { recursive: true });
const logPath = join(outDir, 'runs.jsonl');

const summaries: RunSummary[] = [];
for (const [i, p] of plan.entries()) {
  const runId = `${p.lab}-${p.arm}-${p.rep + 1}`;
  process.stdout.write(`[${i + 1}/${plan.length}] ${runId} … `);
  const s = await runOnce({ client, lab: LABS[p.lab]!, arm: p.arm, runId, logPath });
  summaries.push(s);
  console.log(
    `${s.solved ? 'SOLVED' : 'not solved'} (${s.outcome}) · ${s.turns} turns · ` +
      `${(s.input_tokens + s.output_tokens).toLocaleString('en-US')} tok · $${s.cost_usd}`,
  );
  if (s.outcome === 'api_error') {
    console.error(`  api error: ${s.error} — stopping`);
    break;
  }
}

const rows = summaries
  .map(
    (s) =>
      `| ${s.lab} | ${s.arm} (${ARMS[s.arm].label}) | ${s.solved ? '✅' : '❌'} | ${s.outcome} | ${s.turns} | ` +
      `${s.input_tokens.toLocaleString('en-US')} | ${s.output_tokens.toLocaleString('en-US')} | ${s.kb_calls} | $${s.cost_usd} |`,
  )
  .join('\n');
const total = summaries.reduce((a, s) => a + s.cost_usd, 0);
writeFileSync(
  join(outDir, 'summary.md'),
  `# Eval ${outDir.split('/').pop()}\n\nmodel ${MODEL}, effort ${EFFORT}\n\n` +
    `| lab | arm | solved | outcome | turns | input tok | output tok | kb calls | cost |\n` +
    `|---|---|---|---|---|---|---|---|---|\n${rows}\n\nTotal: $${total.toFixed(2)}\n`,
);
console.log(`\ntotal $${total.toFixed(2)} → ${outDir}`);
