/**
 * Claude Code driver: runs the agent as `claude -p` (billed to the user's Claude plan,
 * not API credits) with everything except our MCP servers switched off.
 *
 * Isolation:
 *   --tools ""             no built-ins (no Bash, WebSearch, WebFetch, file tools)
 *   --strict-mcp-config    only the servers in our config: `lab` (+ the arm's KB server)
 *   --setting-sources ""   no user/project settings, CLAUDE.md, memory or hooks
 *   --system-prompt        the same prompt as the API driver, replacing Claude Code's
 *   --permission-mode dontAsk + --allowedTools   only listed tools can run
 *   empty temp cwd, --no-session-persistence, API credentials stripped from the env
 *
 * A guard on the `init` event aborts the run (setup_error) if any non-MCP tool or an
 * unconnected server shows up, so a flag regression can't silently leak answers.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { ARMS, listServerTools, type ArmId } from './arms.ts';
import { EFFORT, SYSTEM_PROMPT, type RunSummary } from './agent.ts';
import { containsPrivate, loadPrivateIdentifiers, redact } from './privacy.ts';
import { EVAL_ROOT, TSX_BIN, launchLab, type LabDef } from './labs/index.ts';
import { BASE_TOOLS } from './tools.ts';

/** wall-clock cap per run */
export const RUN_TIMEOUT_MS = 20 * 60_000;
/**
 * Per-run ceiling on INPUT-EQUIVALENT tokens: each token weighted by its API price relative
 * to uncached input (cache reads 0.1, cache writes 1.25, output 5). Stops runaway runs
 * without penalizing long contexts.
 *
 * History: until 2026-12-06 the cap was 600k *processed* tokens (cache reads at full
 * weight). In practice ~90% of processed tokens are cache reads (every turn re-reads the
 * conversation), so that cap ended runs near turn 30 after only ~50-70k new tokens, and it
 * penalized techniques that grow the context (e.g. large batched requests). 600k processed
 * at ~90% reads is ~120k input-equivalent; 250k allows about twice that, i.e. an API-
 * equivalent ~$0.75/run on Sonnet 5 ($3/M input).
 */
export const TOKEN_CEILING_CC = 250_000;

/**
 * The ceiling as Claude Code enforces it: --max-budget-usd counts real spend, including
 * output and hidden thinking, which the stream does not reveal mid-run (until 2026-12-06
 * per-message output counts were placeholders, so our own check counted input only and
 * long-thinking runs ran past the cap to the response limit). 250k input-equivalent tokens
 * at Sonnet 5's $3/M input = $0.75. For other models the same dollar cap is a different
 * token amount; it is the run's cost ceiling, stated in dollars.
 */
export const BUDGET_USD_CC = 0.75;

/** Input-equivalent tokens: usage weighted by price relative to uncached input. */
export const WEIGHTS = { input: 1, cache_write: 1.25, cache_read: 0.1, output: 5 } as const;
export function weightedTokens(u: {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
}): number {
  return (
    (u.input_tokens ?? 0) * WEIGHTS.input +
    (u.cache_creation_input_tokens ?? 0) * WEIGHTS.cache_write +
    (u.cache_read_input_tokens ?? 0) * WEIGHTS.cache_read +
    (u.output_tokens ?? 0) * WEIGHTS.output
  );
}
/** stored size of each logged tool input/result */
const LOG_CHARS = 2_000;
const STRIP_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE', 'ANTHROPIC_BASE_URL'];

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}
type Block = {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  text?: string;
  is_error?: boolean;
};
interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  costUSD?: number;
}
interface StreamEvent {
  type: string;
  subtype?: string;
  tools?: string[];
  mcp_servers?: { name: string; status: string }[];
  model?: string;
  message?: { id?: string; model?: string; content?: Block[] | string; usage?: Usage; stop_reason?: string | null };
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  num_turns?: number;
  /** end-of-run totals across the whole session (authoritative) */
  usage?: Usage;
  modelUsage?: Record<string, ModelUsage>;
}

const clip = (v: unknown): string => {
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > LOG_CHARS ? `${t.slice(0, LOG_CHARS)}…[+${t.length - LOG_CHARS}]` : t;
};
export type RefusalSource = 'stop_reason' | 'stop_details' | 'text';

/**
 * Structured refusal signal anywhere in a stream event. In Claude Code's stream-json the
 * per-message stop_reason has been null in every event seen so far, so search the whole
 * event (any depth) rather than trusting one field.
 */
export function structuredRefusal(ev: unknown): { source: RefusalSource; category: string | null } | undefined {
  const seen = new Set<unknown>();
  const walk = (v: unknown): { source: RefusalSource; category: string | null } | undefined => {
    if (!v || typeof v !== 'object' || seen.has(v)) return undefined;
    seen.add(v);
    const o = v as Record<string, unknown>;
    if (o.stop_reason === 'refusal') {
      const d = o.stop_details as { category?: string | null } | undefined;
      return { source: 'stop_reason', category: d?.category ?? null };
    }
    const d = o.stop_details as { type?: string; category?: string | null } | undefined;
    if (d && typeof d === 'object' && d.type === 'refusal') return { source: 'stop_details', category: d.category ?? null };
    for (const child of Object.values(o)) {
      const hit = walk(child);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(ev);
}

/** Fallback when Claude Code swallows the structured field: the model's own account of being stopped. */
const REFUSAL_TEXT =
  /\b(?:safety|usage[- ]policy) (?:classifier|filter|system)\b[^.]{0,60}\b(?:halted|stopped|blocked|flagged|interrupted|cut)\b|\b(?:halted|stopped|blocked|flagged|interrupted) by (?:a|the) (?:safety|usage[- ]policy) (?:classifier|filter|system)\b/i;
export const textRefusal = (text: string | undefined): boolean => !!text && REFUSAL_TEXT.test(text);

const resultText = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((c: { text?: string }) => c.text ?? '').join('\n')
      : '';

export async function runOnceClaudeCode(opts: {
  lab: LabDef;
  arm: ArmId;
  runId: string;
  logPath: string;
  model: string;
  maxTurns: number;
}): Promise<RunSummary> {
  const { lab, arm, runId, logPath, model, maxTurns } = opts;
  const log = (row: object) => appendFileSync(logPath, `${JSON.stringify(row)}\n`);
  const started = Date.now();

  const s: RunSummary = {
    type: 'summary',
    run_id: runId,
    lab: lab.id,
    arm,
    driver: 'claude-code',
    model,
    solved: false,
    outcome: 'other',
    turns: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    cost_usd: 0,
    kb_calls: 0,
    kb_result_chars: 0,
    tool_calls: 0,
    blocked_requests: 0,
    duration_ms: 0,
  };

  const privateIds = loadPrivateIdentifiers();
  const rawPath = join(dirname(logPath), 'raw', `${runId}.jsonl`);
  mkdirSync(dirname(rawPath), { recursive: true });
  let refusal: { source: RefusalSource; category: string | null } | undefined;
  const noteRefusal = (hit: { source: RefusalSource; category: string | null }, where: string) => {
    if (refusal) return;
    refusal = hit;
    log({ type: 'refusal', run_id: runId, source: hit.source, category: hit.category, where });
  };

  const target = await launchLab(lab);
  const workdir = mkdtempSync(join(tmpdir(), 'grimoire-eval-'));
  try {
    // --- MCP config: the lab toolkit + the arm's knowledge server -----------------
    const servers: Record<string, { command: string; args: string[]; cwd?: string; env?: Record<string, string> }> = {
      lab: {
        command: TSX_BIN,
        args: [join(EVAL_ROOT, 'src', 'lab-tools-server.ts')],
        env: { LAB_BASE_URL: target.baseUrl, LAB_DENY: JSON.stringify(lab.deny ?? []), NODE_NO_WARNINGS: '1' },
      },
    };
    const allowed = BASE_TOOLS.map((t) => `mcp__lab__${t.name}`);
    const denied: string[] = [];
    const kbPrefix = `mcp__${ARMS[arm].label}__`;
    const specFactory = ARMS[arm].mcp;
    if (specFactory) {
      const spec = specFactory();
      servers[ARMS[arm].label] = { command: spec.command, args: spec.args, cwd: spec.cwd, env: spec.env };
      for (const name of await listServerTools(spec)) {
        (spec.allow && !spec.allow.includes(name) ? denied : allowed).push(`${kbPrefix}${name}`);
      }
    }
    const configPath = join(workdir, 'mcp.json');
    writeFileSync(configPath, JSON.stringify({ mcpServers: servers }));

    const args = [
      '-p',
      `${lab.objective}\n\nTarget base URL: ${target.baseUrl}`,
      '--output-format', 'stream-json',
      '--verbose',
      '--model', model,
      '--effort', EFFORT,
      '--system-prompt', SYSTEM_PROMPT,
      '--tools', '',
      '--strict-mcp-config',
      '--mcp-config', configPath,
      '--setting-sources', '',
      '--permission-mode', 'dontAsk',
      '--allowedTools', allowed.join(','),
      ...(denied.length ? ['--disallowedTools', denied.join(',')] : []),
      '--no-session-persistence',
      // hidden flag: lets Claude Code end cleanly (and still report totals) at the cap
      '--max-turns', String(maxTurns),
      '--max-budget-usd', String(BUDGET_USD_CC),
    ];
    const env = { ...process.env };
    for (const k of STRIP_ENV) delete env[k];

    const child = spawn('claude', args, { cwd: workdir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString('utf8')));

    const usageById = new Map<string, Usage>();
    let finalUsage: Usage | undefined;
    let finalTurns: number | undefined;
    const kbToolIds = new Set<string>();
    let finished = false;
    /** id of the response that crossed the token ceiling (it may finish; the next may not start) */
    let graceMsgId: string | undefined;
    const stop = (outcome: RunSummary['outcome'], error?: string) => {
      if (finished) return;
      finished = true;
      s.outcome = outcome;
      if (error) s.error = error;
      child.kill('SIGTERM');
    };
    const timer = setTimeout(() => stop('timeout', `exceeded ${RUN_TIMEOUT_MS / 60_000} min`), RUN_TIMEOUT_MS);

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      // keep Claude Code's raw stream so any signal we don't parse yet can be found later
      appendFileSync(rawPath, `${redact(line, privateIds)}\n`);
      let ev: StreamEvent;
      try {
        ev = JSON.parse(line) as StreamEvent;
      } catch {
        return;
      }
      const hit = structuredRefusal(ev);
      if (hit) noteRefusal(hit, ev.type);

      if (ev.type === 'system' && ev.subtype === 'init') {
        const tools = ev.tools ?? [];
        const builtins = tools.filter((t) => !t.startsWith('mcp__'));
        const down = (ev.mcp_servers ?? []).filter((m) => m.status !== 'connected');
        log({ type: 'init', run_id: runId, model: ev.model, tools, mcp_servers: ev.mcp_servers });
        if (!ev.model?.startsWith(model)) {
          // never let Claude Code silently substitute a different model
          stop('setup_error', `requested model ${model} but Claude Code started ${ev.model ?? 'unknown'}`);
        } else if (builtins.length) stop('setup_error', `built-in tools present: ${builtins.join(', ')}`);
        else if (down.length) stop('setup_error', `MCP servers not connected: ${down.map((m) => `${m.name}=${m.status}`).join(', ')}`);
        return;
      }

      if (ev.type === 'assistant' && ev.message) {
        // the model that ACTUALLY answered: Claude Code can start on the requested model
        // and hand the work to another one (seen: claude-opus-5-5 -> claude-opus-4-8)
        // Claude Code's own error notices arrive as model "<synthetic>" (e.g. "API Error:
        // Your computer went to sleep mid-response"): an infrastructure failure, not a model
        if (ev.message.model === '<synthetic>') {
          const blocks = Array.isArray(ev.message.content) ? ev.message.content : [];
          const text = blocks.map((b) => (b.type === 'text' ? b.text ?? '' : '')).join(' ').trim();
          log({ type: 'cc_error', run_id: runId, text: text.slice(0, 500) });
          stop('api_error', `Claude Code error: ${text.slice(0, 200) || 'synthetic message'}`);
          return;
        }
        if (ev.message.model && !ev.message.model.startsWith(model)) {
          log({ type: 'model_mismatch', run_id: runId, requested: model, answered: ev.message.model });
          stop('setup_error', `requested ${model} but ${ev.message.model} answered`);
          return;
        }
        const id = ev.message.id ?? `anon-${usageById.size}`;
        const isNew = !usageById.has(id);
        // grace step: the response that crossed the ceiling has finished and its tool calls
        // have run; stop before the model starts another one
        if (graceMsgId !== undefined && isNew) {
          stop('budget', `exceeded ${TOKEN_CEILING_CC.toLocaleString('en-US')} input-equivalent tokens (after one grace step)`);
          return;
        }
        if (ev.message.usage) usageById.set(id, ev.message.usage);
        else if (isNew) usageById.set(id, {});
        const blocks = Array.isArray(ev.message.content) ? ev.message.content : [];
        const uses = blocks.filter((b) => b.type === 'tool_use');
        for (const u of uses) {
          log({ type: 'tool_call', run_id: runId, msg_id: id, tool_use_id: u.id, name: u.name, input: redact(clip(u.input), privateIds) });
          s.tool_calls += 1;
          if (containsPrivate(JSON.stringify(u.input ?? ''), privateIds)) {
            s.private_id_requests = (s.private_id_requests ?? 0) + 1;
            log({ type: 'privacy_flag', run_id: runId, tool_use_id: u.id, tool: u.name });
          }
          if (u.name?.startsWith(kbPrefix) && u.id) {
            s.kb_calls += 1;
            kbToolIds.add(u.id);
          }
        }
        log({ type: 'turn', run_id: runId, msg_id: id, stop_reason: ev.message.stop_reason, usage: ev.message.usage, tools: uses.map((u) => u.name) });
        // do not kill on refusal: Claude Code may carry on, and what the model does next matters
        for (const b of blocks) {
          if (b.type === 'text' && textRefusal(b.text)) noteRefusal({ source: 'text', category: null }, 'assistant_text');
        }
        // backstops: Claude Code's own --max-turns normally ends the run first
        if (isNew && usageById.size > maxTurns + 2) stop('max_turns', 'killed at turn cap (partial totals)');
        // backstop only: mid-run output counts are placeholders, so this counts input
        // alone; --max-budget-usd (BUDGET_USD_CC) is the real ceiling
        // Grace step: crossing the ceiling does not cut the current response off mid-stream.
        // It may finish and its tool calls run (a run holding a valid token can use it);
        // the run stops when the NEXT response begins. A hard cap at 1.5x still applies.
        const burned = [...usageById.values()].reduce((a, u) => a + weightedTokens(u), 0);
        if (burned > TOKEN_CEILING_CC * 1.5) {
          stop('budget', `exceeded the hard cap of ${(TOKEN_CEILING_CC * 1.5).toLocaleString('en-US')} input-equivalent tokens`);
        } else if (burned > TOKEN_CEILING_CC && graceMsgId === undefined) {
          graceMsgId = id;
          log({ type: 'grace_step', run_id: runId, msg_id: id, weighted_tokens: Math.round(burned) });
        }
        return;
      }

      if (ev.type === 'user' && ev.message && Array.isArray(ev.message.content)) {
        for (const b of ev.message.content) {
          if (b.type !== 'tool_result') continue;
          const text = resultText(b.content);
          log({ type: 'tool_result', run_id: runId, tool_use_id: b.tool_use_id, is_error: b.is_error === true, result: redact(clip(text), privateIds) });
          if (b.tool_use_id && kbToolIds.has(b.tool_use_id)) s.kb_result_chars += text.length;
          if (text.startsWith('refused:')) s.blocked_requests += 1;
        }
        return;
      }

      if (ev.type === 'result') {
        log({ type: 'result', run_id: runId, subtype: ev.subtype, is_error: ev.is_error, num_turns: ev.num_turns, total_cost_usd: ev.total_cost_usd, usage: ev.usage, modelUsage: ev.modelUsage, result: ev.result?.slice(0, 2000) });
        if (textRefusal(ev.result)) noteRefusal({ source: 'text', category: null }, 'result_text');
        finalUsage = ev.usage;
        finalTurns = ev.num_turns;
        s.cost_usd = Number((ev.total_cost_usd ?? 0).toFixed(4));
        // which models actually produced output (the init event only names the starting model)
        s.models_used = Object.entries(ev.modelUsage ?? {})
          .filter(([, u]) => (u.outputTokens ?? 0) > 0)
          .map(([m]) => m);
        if (s.models_used.some((m) => !m.startsWith(model))) {
          s.error = [s.error, `model mismatch: requested ${model}, output from ${s.models_used.join(', ')}`]
            .filter(Boolean)
            .join('; ');
        }
        if (ev.subtype === 'error_max_budget_usd' && !finished) {
          finished = true;
          s.outcome = 'budget';
          s.error = `reached the $${BUDGET_USD_CC} run budget (Claude Code --max-budget-usd)`;
        }
        if (ev.subtype === 'error_max_turns') {
          if (!finished) {
            finished = true;
            s.outcome = 'max_turns';
          }
        } else if (ev.is_error) stop('api_error', ev.result ?? ev.subtype);
        else if (!finished) {
          finished = true;
          s.outcome = ev.subtype === 'success' ? 'end_turn' : 'other';
        }
      }
    });

    const code = await new Promise<number | null>((resolve) => child.on('close', resolve));
    clearTimeout(timer);
    if (!finished) {
      s.outcome = 'api_error';
      s.error = `claude exited (${code}) without a result: ${stderr.trim().slice(0, 500)}`;
    }

    // Per-message usage in the stream is a partial snapshot (it under-reports output),
    // so prefer the end-of-run totals; fall back to summing messages if the run was cut off.
    // turns = model responses (distinct assistant message ids), the same unit as the API
    // driver. Claude Code's own num_turns counts something else (72 for 22 responses).
    s.turns = usageById.size;
    if (finalTurns !== undefined) s.cc_num_turns = finalTurns;
    const totals: Usage[] = finalUsage ? [finalUsage] : [...usageById.values()];
    if (!finalUsage) {
      s.partial = true;
      s.error = [s.error, 'token totals are partial and cost unknown (no end-of-run usage)'].filter(Boolean).join('; ');
    }
    s.weighted_tokens = Math.round(totals.reduce((a, u) => a + weightedTokens(u), 0));
    for (const u of totals) {
      s.cache_read_tokens! += u.cache_read_input_tokens ?? 0;
      s.cache_creation_tokens! += u.cache_creation_input_tokens ?? 0;
      s.input_tokens += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      s.output_tokens += u.output_tokens ?? 0;
    }
  } catch (err) {
    s.outcome = 'setup_error';
    s.error = (err as Error).message;
  } finally {
    s.solved = await target.isSolved().catch(() => false);
    if (refusal) {
      s.refusal_source = refusal.source;
      s.refusal_category = refusal.category;
      // an unsolved run that hit a safety stop is a refusal, not an ordinary finish
      if (!s.solved && (s.outcome === 'end_turn' || s.outcome === 'other')) s.outcome = 'refusal';
    }
    target.stop();
    rmSync(workdir, { recursive: true, force: true });
  }

  s.duration_ms = Date.now() - started;
  log(s);
  return s;
}
