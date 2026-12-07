/**
 * Eval runner. Spends real money, so it refuses to call the API without --approve-spend.
 *
 *   pnpm --filter @grimoire/eval eval --lab kid-sqli --arms A,B,C --repeats 1
 *   pnpm --filter @grimoire/eval eval --lab kid-sqli --arms A,B,C --repeats 1 --approve-spend
 *
 * --driver api          Messages API tool loop (needs API credits)          [default]
 * --driver claude-code  `claude -p` headless (uses your Claude plan's usage, no API credits)
 * --driver deepseek     DeepSeek-V4.1-Flash-1017 over chat completions (plain fetch); needs
 *                       DEEPSEEK_API_KEY, or SARVAM_API_KEY with --provider sarvam
 * --provider <id>       deepseek driver only: deepseek (api.deepseek.com, default) | sarvam
 * --model <id>          default claude-opus-5-5 (Claude drivers) or the provider's model id
 * --max-turns <n>       default 40 (round-1 runs used 40; keep it equal across compared runs)
 *
 * Results: packages/eval/results/<timestamp>/runs.jsonl (+ summary.md).
 */
import { PRIVATE_IDS_FILE, loadPrivateIdentifiers } from './privacy.ts';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { ARMS, type ArmId } from './arms.ts';
import { EFFORT, MAX_TURNS, MODEL, PRICE, TOKEN_CEILING, runOnce, type RunSummary } from './agent.ts';
import { BUDGET_USD_CC, RUN_TIMEOUT_MS, TOKEN_CEILING_CC, runOnceClaudeCode } from './driver-claude.ts';
import { EVAL_ROOT, LABS } from './labs/index.ts';
import {
  DEEPSEEK_MODEL, DEEPSEEK_PRICE, DEEPSEEK_TOKEN_CEILING, PROVIDERS, SARVAM_PRICE_INR,
  isExpectedModel, runOnceDeepSeek, type ProviderId,
} from './driver-deepseek.ts';

/** a run's cost in its own currency (DeepSeek driver) or USD */
const money = (s: { cost_usd: number; cost?: number; currency?: 'USD' | 'INR' }): string =>
  s.currency === 'INR' ? `₹${(s.cost ?? 0).toFixed(2)}` : `$${s.currency ? s.cost : s.cost_usd}`;

const { values } = parseArgs({
  options: {
    lab: { type: 'string', multiple: true },
    arms: { type: 'string', default: 'A,B,C' },
    repeats: { type: 'string', default: '1' },
    seed: { type: 'string', default: '1' },
    driver: { type: 'string', default: 'api' },
    model: { type: 'string' },
    provider: { type: 'string', default: 'deepseek' },
    'max-turns': { type: 'string', default: String(MAX_TURNS) },
    'approve-spend': { type: 'boolean', default: false },
    /** label for the experimental condition, recorded with every run (e.g. fingerprints-v1) */
    condition: { type: 'string', default: 'baseline' },
  },
});

const condition = values.condition!;
if (!/^[a-z0-9][a-z0-9.-]*$/.test(condition)) throw new Error('--condition must be lowercase letters, digits, "." or "-"');
const gitCommit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim() || 'unknown';
const gitDirty = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).stdout.trim() !== '';

const maxTurns = Number(values['max-turns']);
if (!Number.isInteger(maxTurns) || maxTurns < 1) throw new Error('--max-turns must be a positive integer');
const driver = values.driver;
if (driver !== 'api' && driver !== 'claude-code' && driver !== 'deepseek') throw new Error(`unknown driver '${driver}' (api | claude-code | deepseek)`);
const providerId = values.provider as ProviderId;
if (!(providerId in PROVIDERS)) throw new Error(`unknown provider '${values.provider}' (deepseek | sarvam)`);
const provider = PROVIDERS[providerId];
let model: string;
if (driver === 'deepseek') {
  // the provider's own id, or deepseek-flash as the family name of the same model
  model = values.model ?? provider.model;
  if (model !== provider.model && model !== DEEPSEEK_MODEL) throw new Error(`--provider ${providerId} serves ${provider.model}; got --model '${model}'`);
  model = provider.model;
} else {
  model = values.model ?? MODEL;
  if (!/^claude-[a-z0-9-]+$/.test(model)) throw new Error(`model must be a Claude model id like claude-sonnet-5-5, got '${model}'`);
  if (driver === 'api' && model !== MODEL) throw new Error(`the api driver is pinned to ${MODEL}`);
}
const family = driver === 'deepseek' ? 'deepseek' : 'anthropic';

const labIds = values.lab?.length ? values.lab : Object.keys(LABS);
for (const id of labIds) if (!LABS[id]) throw new Error(`unknown lab '${id}' (have: ${Object.keys(LABS).join(', ')})`);
// a blind lab is blind only for models outside its author's family
for (const id of labIds) {
  const lab = LABS[id]!;
  if (lab.kind === 'blind' && lab.authorFamily === family) {
    throw new Error(`${id} was authored by a ${lab.authorFamily} model (PROVENANCE.md): ${family} runs on it are not blind`);
  }
}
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

// a lab's playbook may be revised once its results are recorded; Grimoire runs on it after
// that are a different experiment and must say so
if (arms.includes('C')) {
  for (const id of labIds) {
    const lab = LABS[id]!;
    if (!('frozenPlaybook' in lab)) continue;
    const blob = spawnSync('git', ['hash-object', join(EVAL_ROOT, '..', '..', lab.frozenPlaybook.path)], { encoding: 'utf8' }).stdout.trim();
    if (blob === lab.frozenPlaybook.blob) continue;
    if (condition === 'baseline') {
      throw new Error(
        `${id}: its playbook changed since it was frozen (${lab.frozenPlaybook.blob.slice(0, 7)} → ${blob.slice(0, 7)}). ` +
          'Grimoire runs on it are not comparable with the recorded results: pass --condition <label>, e.g. playbook-v2',
      );
    }
    console.warn(`⚠ ${id}: playbook revised since freezing (${blob.slice(0, 7)}); runs are labelled '${condition}', not comparable with the frozen results`);
  }
}

console.log(`driver ${driver}${driver === 'deepseek' ? ` (${providerId})` : ''} · model ${model} · effort ${EFFORT} · max ${maxTurns} turns`);
const privateIdCount = loadPrivateIdentifiers().length;
console.log(
  privateIdCount
    ? `privacy check: ${privateIdCount} private identifier(s) loaded`
    : `⚠ privacy check is OFF: add your real email(s) to ${PRIVATE_IDS_FILE} (git-ignored), one per line`,
);
console.log(`plan: ${plan.length} run(s) → ${plan.map((p) => `${p.lab}/${p.arm}#${p.rep + 1}`).join(', ')}`);
if (driver === 'api') {
  const worstCase = (plan.length * TOKEN_CEILING * PRICE.input) / 1e6;
  console.log(`ceiling ${TOKEN_CEILING.toLocaleString('en-US')} tok/run · hard worst case ≈ $${worstCase.toFixed(0)}; expected far lower`);
} else if (driver === 'deepseek') {
  // the ceiling is in uncached-input-equivalent tokens; uncached input is the dearest unit per
  // weighted token, so this bounds the spend (plus one final over-ceiling turn per run)
  const perRun = provider.currency === 'USD'
    ? `$${((DEEPSEEK_TOKEN_CEILING * DEEPSEEK_PRICE.peak.miss) / 1e6).toFixed(3)}`
    : `₹${((DEEPSEEK_TOKEN_CEILING * SARVAM_PRICE_INR.input) / 1e6).toFixed(2)} (excl. GST)`;
  console.log(
    `billed to ${provider.keyEnv} · ${RUN_TIMEOUT_MS / 60_000} min and ${DEEPSEEK_TOKEN_CEILING.toLocaleString('en-US')} ` +
      `input-equivalent tokens/run (same weights as the Claude Code driver) · worst case ≈ ${perRun}/run`,
  );
  if (provider.currency === 'INR') console.log('cost is reported in ₹ (introductory price, excl. GST); cost_usd stays 0, never converted');
} else {
  console.log(
    `uses your Claude plan's usage allowance (no API billing) · ${RUN_TIMEOUT_MS / 60_000} min and ` +
      `$${BUDGET_USD_CC} API-equivalent budget/run (= ${TOKEN_CEILING_CC.toLocaleString('en-US')} input-equivalent tokens on Sonnet 5; enforced by Claude Code)`,
  );
  console.log('cost_usd in the results is an API-equivalent estimate only; nothing is billed');
}

if (!values['approve-spend']) {
  console.log('\nDry run only. Re-run with --approve-spend to start the runs.');
  process.exit(0);
}

if (driver === 'deepseek' && !process.env[provider.keyEnv]) {
  console.error(`${provider.keyEnv} is not set (create a key at ${provider.keyUrl})`);
  process.exit(1);
}
const client = driver === 'api' ? new Anthropic() : undefined;
const outDir = join(
  EVAL_ROOT,
  'results',
  new Date().toISOString().replace(/[:.]/g, '-') + (condition === 'baseline' ? '' : `-${condition}`),
);
console.log(`condition: ${condition} · code ${gitCommit}${gitDirty ? ' (uncommitted changes)' : ''}`);
mkdirSync(outDir, { recursive: true });
const logPath = join(outDir, 'runs.jsonl');

const summaries: Array<RunSummary & { cost?: number; currency?: 'USD' | 'INR' }> = [];
// Ctrl-C: stop this harness's lab containers before exiting (they would otherwise keep running)
process.once('SIGINT', () => {
  const ids = spawnSync('docker', ['ps', '-q', '--filter', 'label=grimoire-eval=1'], { encoding: 'utf8' })
    .stdout?.split('\n').filter(Boolean) ?? [];
  if (ids.length) spawnSync('docker', ['kill', ...ids], { stdio: 'ignore', timeout: 30_000 });
  console.error(`\ninterrupted: stopped ${ids.length} lab container(s); partial logs are in ${outDir}`);
  process.exit(130);
});

for (const [i, p] of plan.entries()) {
  const runId = `${p.lab}-${p.arm}-${p.rep + 1}`;
  process.stdout.write(`[${i + 1}/${plan.length}] ${runId} … `);
  const s: RunSummary & { cost?: number; currency?: 'USD' | 'INR' } = client
    ? await runOnce({ client, lab: LABS[p.lab]!, arm: p.arm, runId, logPath, maxTurns })
    : driver === 'deepseek'
      ? await runOnceDeepSeek({ lab: LABS[p.lab]!, arm: p.arm, runId, logPath, maxTurns, provider: providerId })
      : await runOnceClaudeCode({ lab: LABS[p.lab]!, arm: p.arm, runId, logPath, model, maxTurns });
  s.condition = condition;
  s.git_commit = gitCommit + (gitDirty ? '-dirty' : '');
  appendFileSync(logPath, `${JSON.stringify({ type: 'condition', run_id: runId, condition, git_commit: s.git_commit })}\n`);
  summaries.push(s);
  console.log(
    `${s.solved ? 'SOLVED' : 'not solved'} (${s.outcome}) · ${s.turns} turns · ` +
      `${(s.input_tokens + s.output_tokens).toLocaleString('en-US')} tok · ` +
      (s.partial ? 'cost unknown (partial totals)' : money(s)) +
      (s.models_used ? ` · ran on ${s.models_used.join('+') || 'no model output'}` : '') +
      (s.refusal_source ? ` · REFUSAL (${s.refusal_source}${s.refusal_category ? `: ${s.refusal_category}` : ''})` : ''),
  );
  if (s.private_id_requests) {
    console.warn(`  ⚠ PRIVACY: ${s.private_id_requests} request(s) contained one of your private identifiers (redacted in logs)`);
  }
  if (driver === 'deepseek' ? s.models_used?.some((m) => !isExpectedModel(provider, m)) : s.models_used?.some((m) => !m.startsWith(model))) {
    console.warn(`  ⚠ MODEL MISMATCH: requested ${model}; this run does not count for ${model}`);
  }
  if (s.outcome === 'api_error' || s.outcome === 'setup_error' || s.outcome === 'privacy_block') {
    console.error(`  ${s.outcome}: ${s.error} — stopping`);
    break;
  }
}

const rows = summaries
  .map(
    (s) =>
      `| ${s.lab} | ${s.arm} (${ARMS[s.arm].label}) | ${s.models_used?.join('+') ?? s.model} | ${s.solved ? '✅' : '❌'} | ` +
      `${s.outcome} | ${s.refusal_source ? `yes (${s.refusal_source})` : 'no'} | ${s.turns} | ${s.input_tokens.toLocaleString('en-US')}${s.partial ? '*' : ''} | ` +
      `${s.output_tokens.toLocaleString('en-US')}${s.partial ? '*' : ''} | ${s.kb_calls} | ` +
      `${s.partial ? 'unknown' : money(s)} |`,
  )
  .join('\n');
const currency = summaries.find((s) => s.currency)?.currency ?? 'USD';
const total = summaries.reduce((a, s) => a + (s.currency ? s.cost ?? 0 : s.cost_usd), 0);
const totalText = `${currency === 'INR' ? '₹' : '$'}${total.toFixed(currency === 'INR' ? 2 : 4)}`;
writeFileSync(
  join(outDir, 'summary.md'),
  `# Eval ${outDir.split('/').pop()}\n\ndriver ${driver}, model ${model}, effort ${EFFORT}, condition ${condition}, code ${gitCommit}${gitDirty ? ' (uncommitted changes)' : ''}\n` +
    (driver === 'claude-code'
      ? '\nCost is an API-equivalent estimate; runs used the Claude plan allowance.\n\n'
      : driver === 'deepseek'
        ? `\nProvider ${providerId}; cost estimated from usage at list price (${provider.currency === 'INR' ? '₹, excl. GST' : 'USD, peak/off-peak by request start'}).\n\n`
        : '\n') +
    `| lab | arm | ran on | solved | outcome | refusal | turns | input tok | output tok | kb calls | cost |\n` +
    `|---|---|---|---|---|---|---|---|---|---|---|\n${rows}\n\nTotal: ${totalText}` +
    (summaries.some((x) => x.partial) ? ' (excludes runs marked *, whose totals are partial)' : '') +
    '\n',
);
console.log(`\ntotal ${totalText} → ${outDir}`);
