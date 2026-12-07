/**
 * DeepSeek driver: one eval run of DeepSeek-V4.1-Flash-1017 over an OpenAI-compatible
 * chat-completions API, with plain `fetch` (no SDK), the same system prompt, objective, base
 * toolkit, knowledge tools, turn cap, wall-clock limit and work budget as the Claude drivers.
 *
 * Two hosts of the same named model (PROVIDERS below): DeepSeek's own API and Sarvam's Token
 * Factory. Runs record their provider; results from different hosts are not pooled (serving
 * stacks differ, and Sarvam forces one tool call per turn).
 *
 * DeepSeek API facts (api-docs.deepseek.com, read 2026-12-07):
 *   - POST {base}/chat/completions, `Authorization: Bearer $DEEPSEEK_API_KEY`
 *   - model `deepseek-flash` serves DeepSeek-V4.1-Flash-1017
 *   - thinking mode: `thinking: {type: "enabled"}` + `reasoning_effort` (default high); tool
 *     calls are supported in thinking mode
 *   - when a request carries `tools`, the `reasoning_content` of EVERY earlier assistant turn
 *     must be passed back, or the API answers 400. This driver appends each assistant message
 *     exactly as received (content, reasoning_content, tool_calls), never rebuilt or trimmed.
 *   - usage: prompt_tokens = prompt_cache_hit_tokens + prompt_cache_miss_tokens;
 *     completion_tokens_details.reasoning_tokens
 *   - price per 1M tokens, peak (off-peak is half): cache hit $0.006, miss $0.30, output $1.20.
 *     Peak = 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday, excluding Chinese public holidays.
 *
 * Cost is an estimate: holidays are not modelled (counted as peak, so it can only overstate),
 * and the docs do not say which timestamp decides the window (we use the request's start).
 *
 * Sarvam Token Factory facts (docs.sarvam.ai, read 2026-12-07):
 *   - POST https://api.sarvam.ai/v2/chat/completions, `api-subscription-key` header (Bearer
 *     also documented), model `deepseekv4.1-flash-1017`
 *   - `reasoning_effort` low|high|max (default high); response field `reasoning_content`;
 *     whether it must be passed back is NOT documented: we pass it back as for DeepSeek, and a
 *     rejection would surface as a 400 (api_error) on the first run
 *   - usage: prompt_tokens_details.cached_tokens (null on a miss), reasoning_tokens billed
 *     as output; parallel_tool_calls is forced off
 *   - price per 1M tokens (introductory, through 2026): input ₹14, cached ₹0.25, output ₹55,
 *     excluding GST; no peak window
 */
import { appendFileSync } from 'node:fs';
import { connectArm, toOpenAITool, type ArmId } from './arms.ts';
import { EFFORT, SYSTEM_PROMPT, type Outcome, type RunSummary } from './agent.ts';
import { RUN_TIMEOUT_MS, TOKEN_CEILING_CC, WEIGHTS } from './driver-claude.ts';
import { launchLab, type LabDef } from './labs/index.ts';
import { containsPrivate, loadPrivateIdentifiers, redact } from './privacy.ts';
import { BASE_TOOLS, runBaseTool } from './tools.ts';

export type ProviderId = 'deepseek' | 'sarvam';

export interface Provider {
  id: ProviderId;
  /** chat-completions URL (base + path) */
  url: string;
  /** env var holding the key */
  keyEnv: string;
  headers(key: string): Record<string, string>;
  /** `model` sent in the request */
  model: string;
  /** values of the response's `model` that count as the requested model */
  accepted: string[];
  /** provider-specific request fields for thinking mode */
  thinking: Record<string, unknown>;
  currency: 'USD' | 'INR';
  /** price of one response in `currency` */
  cost(u: ChatUsage, at: Date): number;
  /** dashboard where the key is created (for error messages) */
  keyUrl: string;
}

export const DEEPSEEK_MODEL = 'deepseek-flash';
/** what `deepseek-flash` served when this driver was written; responses are checked against it */
export const DEEPSEEK_SERVED = 'DeepSeek-V4.1-Flash-1017';
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const SARVAM_BASE_URL = 'https://api.sarvam.ai/v2';
export const SARVAM_MODEL = 'deepseekv4.1-flash-1017';
/** ₹ per 1M tokens, excluding GST (introductory pricing, through the end of 2026) */
export const SARVAM_PRICE_INR = { input: 14, cached: 0.25, output: 55 } as const;
/**
 * Per-request output cap (reasoning + answer share it). Round 12 ran with the docs' 64k
 * thinking default, and one runaway reasoning turn spent 65,536 tokens, twice the run budget.
 * 16k is the Claude api driver's MAX_TOKENS; DeepSeek's largest ordinary turn in round 12 was
 * 5.2k. Each request also gets at most the budget that remains (see outputCap).
 */
export const DEEPSEEK_TURN_MAX_TOKENS = 16_000;
/** below this much remaining output, the run ends as `budget` instead of sending a starved request */
export const DEEPSEEK_MIN_TURN_TOKENS = 1_024;

/**
 * max_tokens for the next request: the per-turn cap, or what the remaining budget can pay for
 * once the request's own input is counted (estimated: the previous prompt, now mostly cached,
 * plus the new messages as uncached, at ~4 characters per token). Output weighs 5.
 */
export function outputCap(weighted: number, lastPromptTokens: number, newChars: number): number {
  const estInput = lastPromptTokens * WEIGHTS.cache_read + newChars / 4;
  const affordable = Math.floor((DEEPSEEK_TOKEN_CEILING - weighted - estInput) / WEIGHTS.output);
  return Math.min(DEEPSEEK_TURN_MAX_TOKENS, affordable);
}
/**
 * Same work budget as the Claude Code driver: 250k input-equivalent tokens with the SAME
 * weights (cache hit 0.1, uncached input 1, output 5), so both families get the same amount
 * of token work, whatever each provider charges for it.
 */
export const DEEPSEEK_TOKEN_CEILING = TOKEN_CEILING_CC;

/** USD per 1M tokens for deepseek-flash (pricing page, 2026-12-07) */
export const DEEPSEEK_PRICE = {
  peak: { hit: 0.006, miss: 0.3, output: 1.2 },
  offpeak: { hit: 0.003, miss: 0.15, output: 0.6 },
} as const;

/** Peak: 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday (Chinese holidays not modelled). */
export function isPeak(at: Date): boolean {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return false;
  const m = at.getUTCHours() * 60 + at.getUTCMinutes();
  return (m >= 60 && m < 240) || (m >= 360 && m < 600);
}

/** Usage as either host reports it (DeepSeek's cache fields, or the OpenAI-style details). */
export interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number | null } | null;
  completion_tokens_details?: { reasoning_tokens?: number } | null;
}

/** cache-hit and uncached prompt tokens, from whichever fields the host returned */
export function promptSplit(u: ChatUsage): { hit: number; miss: number } {
  const hit = u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
  const miss = u.prompt_cache_miss_tokens ?? Math.max(0, (u.prompt_tokens ?? 0) - hit);
  return { hit, miss };
}

/** USD for one response, priced by the window its request started in. */
export function deepseekCost(u: ChatUsage, at: Date): number {
  const p = isPeak(at) ? DEEPSEEK_PRICE.peak : DEEPSEEK_PRICE.offpeak;
  const { hit, miss } = promptSplit(u);
  return (hit * p.hit + miss * p.miss + (u.completion_tokens ?? 0) * p.output) / 1e6;
}

export function sarvamCostInr(u: ChatUsage): number {
  const { hit, miss } = promptSplit(u);
  const p = SARVAM_PRICE_INR;
  return (hit * p.cached + miss * p.input + (u.completion_tokens ?? 0) * p.output) / 1e6;
}

/** Input-equivalent tokens with the Claude driver's weights (see DEEPSEEK_TOKEN_CEILING). */
export function weightedChatTokens(u: ChatUsage): number {
  const { hit, miss } = promptSplit(u);
  return hit * WEIGHTS.cache_read + miss * WEIGHTS.input + (u.completion_tokens ?? 0) * WEIGHTS.output;
}

export const PROVIDERS: Record<ProviderId, Provider> = {
  deepseek: {
    id: 'deepseek',
    url: `${DEEPSEEK_BASE_URL}/chat/completions`,
    keyEnv: 'DEEPSEEK_API_KEY',
    headers: (key) => ({ authorization: `Bearer ${key}` }),
    model: DEEPSEEK_MODEL,
    accepted: [DEEPSEEK_MODEL, DEEPSEEK_SERVED],
    thinking: { thinking: { type: 'enabled' }, reasoning_effort: EFFORT },
    currency: 'USD',
    cost: deepseekCost,
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  sarvam: {
    id: 'sarvam',
    url: `${SARVAM_BASE_URL}/chat/completions`,
    keyEnv: 'SARVAM_API_KEY',
    // the docs name api-subscription-key as required and also accept Bearer; send both
    headers: (key) => ({ 'api-subscription-key': key, authorization: `Bearer ${key}` }),
    model: SARVAM_MODEL,
    accepted: [SARVAM_MODEL, DEEPSEEK_SERVED],
    thinking: { reasoning_effort: EFFORT },
    currency: 'INR',
    cost: (u) => sarvamCostInr(u),
    keyUrl: 'https://indus.sarvam.ai/key-management',
  },
};

/** true when a response's `model` is the one we asked for (alias or the served version) */
export const isExpectedModel = (p: Provider, m: string | undefined): boolean =>
  !!m && p.accepted.some((x) => m.toLowerCase() === x.toLowerCase());

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
/** An assistant message exactly as the API returned it; never rebuilt (reasoning_content rule). */
type AssistantMessage = { role: 'assistant'; content: string | null; reasoning_content?: string | null; tool_calls?: ToolCall[] } & Record<string, unknown>;
type Message =
  | { role: 'system' | 'user'; content: string }
  | AssistantMessage
  | { role: 'tool'; tool_call_id: string; content: string };

interface Completion {
  model?: string;
  choices?: Array<{ finish_reason?: string; message?: AssistantMessage }>;
  usage?: ChatUsage;
}

const LOG_CHARS = 2_000;
const clip = (v: unknown): string => {
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > LOG_CHARS ? `${t.slice(0, LOG_CHARS)}…[+${t.length - LOG_CHARS}]` : t;
};
const RETRIES = 3;
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

class ApiError extends Error {}

export type DeepSeekRunSummary = RunSummary & {
  provider: ProviderId;
  /** cost in the provider's own currency (USD for DeepSeek, INR excl. GST for Sarvam) */
  cost: number;
  currency: 'USD' | 'INR';
  reasoning_tokens: number;
  peak_requests: number;
  offpeak_requests: number;
};

/**
 * One chat-completions call. Retries transport failures, 429 and 5xx (with backoff); any other
 * status (400 included: a malformed conversation is our bug, not the model's) is final.
 */
async function complete(url: string, headers: Record<string, string>, body: object, signal: AbortSignal): Promise<Completion> {
  let last = '';
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2_000 * 2 ** (attempt - 1)));
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      last = `network: ${(err as Error).message}`;
      continue;
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return JSON.parse(text) as Completion;
      } catch {
        throw new ApiError(`unparseable response (${text.length} bytes)`);
      }
    }
    last = `${res.status} ${text.slice(0, 300)}`;
    if (!RETRYABLE.has(res.status)) break;
  }
  throw new ApiError(last);
}

export async function runOnceDeepSeek(opts: {
  lab: LabDef;
  arm: ArmId;
  runId: string;
  logPath: string;
  maxTurns: number;
  provider?: ProviderId;
  /** tests point this at a local mock (the full chat-completions URL) */
  url?: string;
  apiKey?: string;
}): Promise<DeepSeekRunSummary> {
  const { lab, arm, runId, logPath, maxTurns } = opts;
  const provider = PROVIDERS[opts.provider ?? 'deepseek'];
  const url = opts.url ?? provider.url;
  const apiKey = opts.apiKey ?? process.env[provider.keyEnv] ?? '';
  const privateIds = loadPrivateIdentifiers();
  const log = (row: object) => appendFileSync(logPath, `${redact(JSON.stringify(row), privateIds)}\n`);
  const started = Date.now();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), RUN_TIMEOUT_MS);

  const s: DeepSeekRunSummary = {
    type: 'summary', run_id: runId, lab: lab.id, arm, driver: 'deepseek', provider: provider.id, model: provider.model,
    currency: provider.currency, cost: 0,
    solved: false, outcome: 'other', turns: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0,
    weighted_tokens: 0, cost_usd: 0, kb_calls: 0, kb_result_chars: 0, tool_calls: 0, blocked_requests: 0,
    duration_ms: 0, reasoning_tokens: 0, peak_requests: 0, offpeak_requests: 0,
  };
  const models = new Set<string>();
  let cost = 0;
  let weighted = 0;
  let lastPromptTokens = 0;
  /** messages already sent once (the next request's new, uncached part starts here) */
  let sentCount = 0;
  const finish = (outcome: Outcome, error?: string) => {
    s.outcome = outcome;
    if (error) s.error = error;
  };

  if (!apiKey) {
    finish('setup_error', `${provider.keyEnv} is not set (create a key at ${provider.keyUrl})`);
    s.duration_ms = Date.now() - started;
    log(s);
    return s;
  }

  let target: Awaited<ReturnType<typeof launchLab>> | undefined;
  let kb: Awaited<ReturnType<typeof connectArm>> | undefined;
  try {
    target = await launchLab(lab);
    kb = await connectArm(arm);
  } catch (err) {
    target?.stop();
    await kb?.close().catch(() => {});
    clearTimeout(timer);
    finish('setup_error', (err as Error).message);
    s.duration_ms = Date.now() - started;
    log(s);
    return s;
  }

  const toolDefs = [...BASE_TOOLS, ...kb.tools];
  const tools = toolDefs.map(toOpenAITool);
  const messages: Message[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `${lab.objective}\n\nTarget base URL: ${target.baseUrl}` },
  ];
  log({ type: 'init', run_id: runId, provider: provider.id, model: provider.model, url: url === provider.url ? url : 'override', tools: toolDefs.map((t) => t.name) });

  try {
    for (;;) {
      if (s.turns >= maxTurns) {
        finish('max_turns');
        break;
      }
      if (weighted >= DEEPSEEK_TOKEN_CEILING) {
        finish('budget');
        break;
      }
      const newChars = JSON.stringify(messages.slice(sentCount)).length;
      const maxTokens = outputCap(weighted, lastPromptTokens, newChars);
      if (maxTokens < DEEPSEEK_MIN_TURN_TOKENS) {
        log({ type: 'budget_stop', run_id: runId, weighted_tokens: Math.round(weighted), max_tokens_affordable: maxTokens });
        finish('budget');
        break;
      }
      // privacy: nothing that contains one of the operator's identifiers ever leaves the machine
      if (containsPrivate(JSON.stringify(messages), privateIds)) {
        log({ type: 'privacy_block', run_id: runId, turn: s.turns + 1 });
        finish('privacy_block', 'the next request contained a private identifier; it was not sent');
        break;
      }

      const at = new Date();
      const peak = provider.id === 'deepseek' && isPeak(at);
      const res = await complete(
        url,
        provider.headers(apiKey),
        { model: provider.model, messages, tools, ...provider.thinking, max_tokens: maxTokens, stream: false },
        deadline.signal,
      );
      sentCount = messages.length;
      s.turns += 1;
      if (peak) s.peak_requests += 1;
      else s.offpeak_requests += 1;
      const u = res.usage ?? {};
      const { hit, miss } = promptSplit(u);
      lastPromptTokens = hit + miss;
      s.input_tokens += hit + miss;
      s.cache_read_tokens = (s.cache_read_tokens ?? 0) + hit;
      s.output_tokens += u.completion_tokens ?? 0;
      s.reasoning_tokens += u.completion_tokens_details?.reasoning_tokens ?? 0;
      weighted += weightedChatTokens(u);
      s.weighted_tokens = Math.round(weighted);
      cost += provider.cost(u, at);
      if (res.model) models.add(res.model);

      const choice = res.choices?.[0];
      const msg = choice?.message;
      const calls = msg?.tool_calls ?? [];
      log({
        type: 'turn', run_id: runId, turn: s.turns, finish_reason: choice?.finish_reason ?? null, model: res.model, max_tokens: maxTokens,
        peak, usage: u, reasoning_chars: (msg?.reasoning_content ?? '').length, tools: calls.map((c) => c.function?.name),
      });
      if (!msg) throw new ApiError('response has no message');
      if (!isExpectedModel(provider, res.model)) log({ type: 'model_mismatch', run_id: runId, requested: provider.model, answered: res.model });

      // verbatim: the next request must carry this turn's reasoning_content unchanged
      messages.push(msg);

      const reason = choice?.finish_reason;
      if (reason === 'content_filter') {
        s.refusal_source = 'stop_reason';
        s.refusal_category = 'content_filter';
        finish('refusal');
        break;
      }
      if (reason === 'length') {
        // a truncated turn may hold a partial tool call; don't execute it. Cut short by the
        // remaining budget rather than the per-turn cap: the run is out of budget.
        finish(maxTokens < DEEPSEEK_TURN_MAX_TOKENS ? 'budget' : 'max_tokens');
        break;
      }
      if (reason !== 'tool_calls' || calls.length === 0) {
        finish(reason === 'stop' ? 'end_turn' : 'other', reason === 'stop' ? undefined : `finish_reason ${reason}`);
        log({ type: 'result', run_id: runId, finish_reason: reason, result: clip(msg.content ?? '') });
        break;
      }

      let kbChars = 0;
      for (const call of calls) {
        s.tool_calls += 1;
        const name = call.function?.name ?? '';
        let input: unknown;
        let out: { text: string; isError: boolean; blocked?: boolean };
        try {
          input = JSON.parse(call.function?.arguments || '{}');
        } catch {
          input = undefined;
        }
        log({ type: 'tool_call', run_id: runId, tool_use_id: call.id, name, input: clip(input ?? call.function?.arguments ?? '') });
        if (containsPrivate(JSON.stringify(input ?? call.function?.arguments ?? ''), privateIds)) {
          s.private_id_requests = (s.private_id_requests ?? 0) + 1;
          log({ type: 'privacy_flag', run_id: runId, tool_use_id: call.id, tool: name });
        }
        if (input === undefined) {
          out = { text: 'error: tool arguments are not valid JSON', isError: true };
        } else if (kb.has(name)) {
          out = await kb.call(name, input);
          s.kb_calls += 1;
          kbChars += out.text.length;
        } else if (BASE_TOOLS.some((t) => t.name === name)) {
          out = await runBaseTool(name, input, { baseUrl: target.baseUrl, deny: lab.deny });
        } else {
          out = { text: `error: unknown tool ${name}`, isError: true };
        }
        if (out.blocked) s.blocked_requests += 1;
        log({ type: 'tool_result', run_id: runId, tool_use_id: call.id, is_error: out.isError, result: clip(out.text) });
        // one tool message per call, in call order, each answering its tool_call_id
        messages.push({ role: 'tool', tool_call_id: call.id, content: out.isError ? `[error] ${out.text}` : out.text });
      }
      s.kb_result_chars += kbChars;
    }
  } catch (err) {
    if (deadline.signal.aborted) finish('timeout', `wall clock ${RUN_TIMEOUT_MS / 60_000} min`);
    else finish('api_error', (err as Error).message);
  } finally {
    clearTimeout(timer);
    s.solved = await target.isSolved().catch(() => false);
    target.stop();
    await kb.close().catch(() => {});
  }

  s.models_used = [...models];
  s.cost = Number(cost.toFixed(4));
  // cost_usd is only filled in USD; Sarvam's rupee price is never converted at a guessed rate
  s.cost_usd = provider.currency === 'USD' ? s.cost : 0;
  s.duration_ms = Date.now() - started;
  log(s);
  return s;
}
