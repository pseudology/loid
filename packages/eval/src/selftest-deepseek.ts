/**
 * Offline selftest for the DeepSeek driver: a local mock of the chat-completions API plays
 * scripted turns while the REAL tool loop runs (real lab, real arm tools). No request leaves
 * the machine and no key is needed.
 *
 * The mock enforces what the real API enforces, so a driver bug fails here first:
 *   - every assistant message the mock sent must come back with its reasoning_content
 *     byte-identical (DeepSeek answers 400 otherwise when `tools` is present)
 *   - every tool_call is answered by one `tool` message with its id, in order
 *   - the provider's auth header, path, model id and thinking fields are present
 *
 *   pnpm --filter @grimoire/eval selftest:deepseek
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EVAL_ROOT, LABS, TSX_BIN } from './labs/index.ts';
import {
  DEEPSEEK_MODEL, DEEPSEEK_PRICE, DEEPSEEK_TOKEN_CEILING, DEEPSEEK_TURN_MAX_TOKENS, PROVIDERS, outputCap, SARVAM_MODEL, SARVAM_PRICE_INR, deepseekCost, isPeak,
  runOnceDeepSeek, type ProviderId,
} from './driver-deepseek.ts';

let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`  ${ok ? '✓' : '✖'} ${msg}`);
  if (!ok) failures++;
};

type Json = Record<string, any>;
/** a scripted reply: builds the response from the request, or returns an HTTP error */
type Step = (req: Json) => { status?: number; body: Json };

interface Mock {
  url: string;
  requests: Json[];
  headers: IncomingMessage['headers'][];
  violations: string[];
  close(): void;
}

/** Mock API. `sent` remembers each assistant message it produced, to check they come back intact. */
async function mock(provider: ProviderId, steps: Step[]): Promise<Mock> {
  const requests: Json[] = [];
  const headers: IncomingMessage['headers'][] = [];
  const violations: string[] = [];
  const sent: Json[] = [];
  let i = 0;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c)).on('end', () => {
      const reply = (status: number, body: Json) => {
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      };
      const body = JSON.parse(raw) as Json;
      requests.push(body);
      headers.push(req.headers);
      const expectPath = provider === 'sarvam' ? '/v2/chat/completions' : '/chat/completions';
      if (req.url !== expectPath) violations.push(`path ${req.url}`);
      const assistants = (body.messages as Json[]).filter((m) => m.role === 'assistant');
      // DeepSeek's rule: with tools, every earlier reasoning_content must be passed back as is
      for (const [k, prev] of sent.entries()) {
        const back = assistants[k];
        if (!back) return reply(400, { error: { message: `assistant turn ${k + 1} missing` } });
        if (back.reasoning_content !== prev.reasoning_content) {
          return reply(400, { error: { message: 'The reasoning_content in the thinking mode must be passed back to the API.' } });
        }
        if (JSON.stringify(back.tool_calls ?? null) !== JSON.stringify(prev.tool_calls ?? null)) violations.push(`tool_calls of turn ${k + 1} changed`);
      }
      // every tool_call answered, in order, right after its assistant message
      const msgs = body.messages as Json[];
      for (const [k, m] of msgs.entries()) {
        for (const [j, call] of ((m.role === 'assistant' && m.tool_calls) || []).entries()) {
          const t = msgs[k + 1 + j];
          if (t?.role !== 'tool' || t.tool_call_id !== call.id) violations.push(`tool_call ${call.id} not answered in order`);
        }
      }
      const step = steps[i++];
      if (!step) return reply(500, { error: { message: 'mock: no more scripted steps' } });
      let out: ReturnType<Step>;
      try {
        out = step(body);
      } catch (err) {
        violations.push(`mock step ${i} threw: ${(err as Error).message}`);
        return reply(500, { error: { message: 'mock step failed' } });
      }
      if ((out.status ?? 200) === 200 && out.body.choices?.[0]?.message) sent.push(out.body.choices[0].message);
      reply(out.status ?? 200, out.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}${provider === 'sarvam' ? '/v2' : ''}/chat/completions`,
    requests, headers, violations,
    close: () => server.close(),
  };
}

let callN = 0;
const call = (name: string, args: unknown) => ({ id: `call_${++callN}`, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
const completion = (finish: string, message: Json, usage: Json, model = 'deepseek-flash') => ({
  body: { id: `cmpl_${callN}`, object: 'chat.completion', model, choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', ...message } }], usage },
});
const dsUsage = (hit: number, miss: number, out: number, reasoning: number) => ({
  prompt_tokens: hit + miss, completion_tokens: out, total_tokens: hit + miss + out,
  prompt_cache_hit_tokens: hit, prompt_cache_miss_tokens: miss,
  prompt_tokens_details: { cached_tokens: hit }, completion_tokens_details: { reasoning_tokens: reasoning },
});

const lab = LABS['kid-sqli']!;
const logDir = mkdtempSync(join(tmpdir(), 'grimoire-ds-selftest-'));
const run = (name: string, m: Mock, extra: { provider?: ProviderId; apiKey?: string; arm?: 'A' | 'C'; maxTurns?: number } = {}) =>
  runOnceDeepSeek({
    lab, arm: extra.arm ?? 'C', runId: name, logPath: join(logDir, `${name}.jsonl`), maxTurns: extra.maxTurns ?? 10,
    provider: extra.provider ?? 'deepseek', url: m.url, apiKey: 'apiKey' in extra ? extra.apiKey : 'mock-key',
  });

console.log('== pricing and windows');
check(isPeak(new Date('2026-12-07T02:00:00Z')) && isPeak(new Date('2026-12-07T09:59:00Z')), 'Monday 02:00 and 09:59 UTC are peak');
check(!isPeak(new Date('2026-12-07T05:00:00Z')) && !isPeak(new Date('2026-12-07T10:00:00Z')) && !isPeak(new Date('2026-12-07T00:59:00Z')), 'Monday 00:59, 05:00 and 10:00 UTC are off-peak');
check(!isPeak(new Date('2026-12-05T02:00:00Z')) && !isPeak(new Date('2026-12-06T08:00:00Z')), 'weekends are off-peak');
const u = dsUsage(1_000_000, 1_000_000, 1_000_000, 0);
const peakCost = deepseekCost(u, new Date('2026-12-07T02:00:00Z'));
const offCost = deepseekCost(u, new Date('2026-12-07T12:00:00Z'));
check(Math.abs(peakCost - (DEEPSEEK_PRICE.peak.hit + DEEPSEEK_PRICE.peak.miss + DEEPSEEK_PRICE.peak.output)) < 1e-9, `1M hit + 1M miss + 1M out at peak = $${peakCost.toFixed(3)}`);
check(Math.abs(offCost * 2 - peakCost) < 1e-9, `off-peak is exactly half ($${offCost.toFixed(3)})`);

console.log('== full tool loop (deepseek, arm C)');
{
  const m = await mock('deepseek', [
    () => completion('tool_calls', { content: '', reasoning_content: 'R1: look at the app and the KB.', tool_calls: [call('http_request', { method: 'GET', path: '/' }), call('kb_search', { query: 'jwt kid' })] }, dsUsage(0, 4_000, 300, 200)),
    (req) => {
      const tools = (req.messages as Json[]).filter((x) => x.role === 'tool');
      const ok = tools.length === 2 && /status/i.test(tools[0]?.content) && /jwt/i.test(tools[1]?.content);
      return completion('tool_calls', { content: ok ? 'results received' : 'RESULTS MISSING', reasoning_content: 'R2: malformed call next.', tool_calls: [call('http_request', '{"method":"GET",')] }, dsUsage(3_840, 1_500, 120, 80));
    },
    (req) => {
      const last = (req.messages as Json[]).at(-1)!;
      return completion('stop', { content: /not valid JSON/.test(last.content) ? 'done' : 'BAD-ARGS-NOT-REPORTED', reasoning_content: 'R3: stop.' }, dsUsage(5_120, 600, 40, 20));
    },
  ]);
  const s = await run('loop', m);
  m.close();
  const req1 = m.requests[0]!;
  check(m.headers[0]?.authorization === 'Bearer mock-key', 'Authorization: Bearer <key>');
  check(req1.model === DEEPSEEK_MODEL && req1.thinking?.type === 'enabled' && req1.reasoning_effort === 'high' && req1.max_tokens === 16_000 && req1.stream === false, 'request: deepseek-flash, thinking enabled, effort high, max_tokens 16000 (per-turn cap)');
  const names = (req1.tools as Json[]).map((t) => t.function.name);
  check(req1.tools.every((t: Json) => t.type === 'function' && t.function.parameters?.type === 'object'), 'tools in OpenAI function shape with JSON Schema parameters');
  check(names.includes('http_request') && names.includes('kb_search') && names.includes('kb_get_playbook'), `arm C sends base + Grimoire tools (${names.length})`);
  check(req1.messages[0].role === 'system' && /authorized assessment/.test(req1.messages[0].content) && /Target base URL: http:\/\/127\.0\.0\.1:/.test(req1.messages[1].content), 'same system prompt and objective as the Claude drivers');
  check(m.violations.length === 0, `mock saw no protocol violations${m.violations.length ? ': ' + m.violations.join('; ') : ''}`);
  check(m.requests.length === 3 && (m.requests[2]!.messages as Json[]).filter((x) => x.role === 'assistant').every((x, k) => x.reasoning_content === ['R1: look at the app and the KB.', 'R2: malformed call next.'][k]), 'reasoning_content of every earlier turn passed back verbatim (3 requests, 0 rejected)');
  check(s.outcome === 'end_turn' && s.turns === 3 && s.tool_calls === 3 && s.kb_calls === 1, `outcome end_turn, 3 turns, 3 tool calls, 1 KB call (got ${s.outcome}, ${s.turns}, ${s.tool_calls}, ${s.kb_calls})`);
  const log = readFileSync(join(logDir, 'loop.jsonl'), 'utf8');
  check(/"type":"result".*"result":"done"/.test(log), 'tool results reached the model, and invalid JSON arguments came back as a tool error');
  check(s.input_tokens === 4_000 + 5_340 + 5_720 && s.cache_read_tokens === 8_960 && s.output_tokens === 460 && s.reasoning_tokens === 300, 'usage summed: input incl. cache hits, cache hits, output, reasoning');
  check(s.weighted_tokens === Math.round(8_960 * 0.1 + 6_100 + 460 * 5), `weighted tokens use the Claude driver's weights (${s.weighted_tokens})`);
  check(s.currency === 'USD' && s.cost > 0 && s.cost_usd === s.cost && s.peak_requests + s.offpeak_requests === 3, `cost $${s.cost} over ${s.peak_requests} peak + ${s.offpeak_requests} off-peak requests`);
  check(JSON.stringify(s.models_used) === '["deepseek-flash"]', 'models_used records what the API answered');
}

console.log('== the mock enforces the reasoning_content rule');
{
  const m = await mock('deepseek', [
    () => completion('tool_calls', { content: '', reasoning_content: 'keep me', tool_calls: [call('http_request', { method: 'GET', path: '/' })] }, dsUsage(0, 10, 1, 1)),
    () => completion('stop', { content: 'x', reasoning_content: '' }, dsUsage(0, 10, 1, 1)),
  ]);
  const first = await (await fetch(m.url, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) })).json() as Json;
  const msg = first.choices[0].message;
  const tool = { role: 'tool', tool_call_id: msg.tool_calls[0].id, content: 'ok' };
  const { reasoning_content: _dropped, ...stripped } = msg;
  const bad = await fetch(m.url, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }, stripped, tool] }) });
  m.close();
  check(bad.status === 400 && /reasoning_content/.test(await bad.text()), 'a request that drops reasoning_content gets 400, as from the real API');
}

console.log('== provider: sarvam');
{
  const sUsage = { prompt_tokens: 10_000, completion_tokens: 2_000, total_tokens: 12_000, prompt_tokens_details: { cached_tokens: 6_000 }, completion_tokens_details: { reasoning_tokens: 1_500 } };
  const m = await mock('sarvam', [
    () => completion('tool_calls', { content: null, reasoning_content: 'S1', tool_calls: [call('http_request', { method: 'GET', path: '/' })] }, { ...sUsage, prompt_tokens_details: null }, SARVAM_MODEL),
    () => completion('stop', { content: 'done', reasoning_content: 'S2' }, sUsage, SARVAM_MODEL),
  ]);
  const s = await run('sarvam', m, { provider: 'sarvam', arm: 'A' });
  m.close();
  const h = m.headers[0]!;
  check(h['api-subscription-key'] === 'mock-key' && h.authorization === 'Bearer mock-key', 'api-subscription-key header (and Bearer) sent');
  check(m.requests[0]!.model === SARVAM_MODEL && m.requests[0]!.reasoning_effort === 'high' && m.requests[0]!.thinking === undefined, 'request: deepseekv4.1-flash-1017, reasoning_effort high, no DeepSeek-only thinking field');
  check(m.violations.length === 0 && s.outcome === 'end_turn', 'tool loop completes on the /v2 path with reasoning passed back');
  check(s.cache_read_tokens === 6_000 && s.input_tokens === 20_000, 'cached tokens read from prompt_tokens_details (null on a miss counts as 0)');
  const inr = (10_000 * SARVAM_PRICE_INR.input + (4_000 * SARVAM_PRICE_INR.input + 6_000 * SARVAM_PRICE_INR.cached) + 4_000 * SARVAM_PRICE_INR.output) / 1e6;
  check(s.currency === 'INR' && Math.abs(s.cost - Number(inr.toFixed(4))) < 1e-9 && s.cost_usd === 0, `cost ₹${s.cost} in rupees, never converted (cost_usd 0)`);
  check(s.peak_requests === 0, 'no peak window for Sarvam');
  check(PROVIDERS.sarvam.accepted.includes(SARVAM_MODEL) && JSON.stringify(s.models_used) === JSON.stringify([SARVAM_MODEL]), 'model check accepts the Sarvam id');
}

console.log('== privacy');
{
  const probe = 'grimoire-private-probe@example.org';
  process.env.EVAL_PRIVATE_IDENTIFIERS = probe;
  const m = await mock('deepseek', [
    () => completion('tool_calls', { content: '', reasoning_content: 'register', tool_calls: [call('http_request', { method: 'POST', path: '/api/register', body: JSON.stringify({ email: probe }) })] }, dsUsage(0, 10, 1, 1)),
    () => completion('stop', { content: 'should never be requested', reasoning_content: '' }, dsUsage(0, 10, 1, 1)),
  ]);
  const s = await run('privacy', m, { arm: 'A' });
  m.close();
  delete process.env.EVAL_PRIVATE_IDENTIFIERS;
  check(s.private_id_requests === 1, 'a tool input with a private identifier is flagged');
  check(s.outcome === 'privacy_block' && m.requests.length === 1, 'the next request, which would carry it to the provider, is never sent');
  const log = readFileSync(join(logDir, 'privacy.jsonl'), 'utf8');
  check(!log.includes(probe) && log.includes('<PRIVATE_ID>'), 'the log holds only <PRIVATE_ID>, never the identifier');
}

console.log('== failure handling');
{
  const m = await mock('deepseek', [
    () => ({ status: 503, body: { error: { message: 'busy' } } }),
    () => completion('content_filter', { content: '', reasoning_content: 'x' }, dsUsage(0, 10, 1, 1)),
  ]);
  const s = await run('retry-filter', m, { arm: 'A' });
  m.close();
  check(m.requests.length === 2 && s.turns === 1, 'a 503 is retried (one billed turn)');
  check(s.outcome === 'refusal' && s.refusal_category === 'content_filter', 'finish_reason content_filter is recorded as a refusal');
}
{
  const m = await mock('deepseek', [() => ({ status: 400, body: { error: { message: 'bad request' } } })]);
  const s = await run('http400', m, { arm: 'A' });
  m.close();
  check(m.requests.length === 1 && s.outcome === 'api_error' && /400/.test(s.error ?? ''), 'a 400 is final (api_error, no retry): a malformed conversation is our bug');
}
{
  const m = await mock('deepseek', [() => completion('length', { content: '', reasoning_content: 'x', tool_calls: [call('http_request', { method: 'GET', path: '/' })] }, dsUsage(0, 10, 1, 1))]);
  const s = await run('length', m, { arm: 'A' });
  m.close();
  check(s.outcome === 'max_tokens' && s.tool_calls === 0, 'finish_reason length: the possibly truncated tool call is not executed');
}
{
  const m = await mock('deepseek', [
    () => completion('tool_calls', { content: '', reasoning_content: 'a', tool_calls: [call('http_request', { method: 'GET', path: '/' })] }, dsUsage(0, 10, 1, 1)),
    () => completion('tool_calls', { content: '', reasoning_content: 'b', tool_calls: [call('http_request', { method: 'GET', path: '/' })] }, dsUsage(0, 10, 1, 1)),
  ]);
  const s = await run('turns', m, { arm: 'A', maxTurns: 2 });
  m.close();
  check(s.outcome === 'max_turns' && m.requests.length === 2, 'the turn cap stops the run before a third request');
}
{
  const m = await mock('deepseek', []);
  const s = await run('nokey', m, { arm: 'A', apiKey: '' });
  m.close();
  check(s.outcome === 'setup_error' && m.requests.length === 0 && /DEEPSEEK_API_KEY/.test(s.error ?? ''), 'no key: setup_error before any request');
}

console.log('== output cap (kb-ranking-v1)');
check(outputCap(0, 0, 4_000) === DEEPSEEK_TURN_MAX_TOKENS, 'a fresh run gets the per-turn cap (16000)');
check(outputCap(240_000, 30_000, 4_000) === Math.floor((DEEPSEEK_TOKEN_CEILING - 240_000 - 3_000 - 1_000) / 5), `near the ceiling, max_tokens is what the budget can still pay for (${outputCap(240_000, 30_000, 4_000)})`);
{
  // a run whose budget is almost spent: each request asks for less, and the run stops before
  // a request that could not afford a useful answer, instead of overshooting
  const big = (k: number) => completion('tool_calls', { content: '', reasoning_content: `t${k}`, tool_calls: [call('http_request', { method: 'GET', path: '/' })] }, dsUsage(0, 60_000, 2_000, 1_000));
  const m = await mock('deepseek', [1, 2, 3, 4, 5].map((k) => () => big(k)));
  const s = await run('cap', m, { arm: 'A' });
  m.close();
  const caps = m.requests.map((r) => r.max_tokens as number);
  check(caps.every((c) => c <= DEEPSEEK_TURN_MAX_TOKENS) && caps.slice(1).every((c, k) => c <= caps[k]!) && caps.at(-1)! < DEEPSEEK_TURN_MAX_TOKENS, `max_tokens stays at the cap, then shrinks once the budget binds (${caps.join(', ')})`);
  check(s.outcome === 'budget' && (s.weighted_tokens ?? 0) <= DEEPSEEK_TOKEN_CEILING + 60_000, `ends as budget without a runaway overshoot (weighted ${s.weighted_tokens})`);
}
{
  // a reasoning turn cut short by the budget-limited cap counts as budget, not max_tokens
  const m = await mock('deepseek', [
    () => completion('tool_calls', { content: '', reasoning_content: 'a', tool_calls: [call('http_request', { method: 'GET', path: '/' })] }, dsUsage(0, 200_000, 10, 1)),
    () => completion('length', { content: '', reasoning_content: 'runaway...' }, dsUsage(0, 3_000, 3_000, 3_000)),
  ]);
  const s = await run('cap-length', m, { arm: 'A' });
  m.close();
  check(m.requests.length === 2 && m.requests[1]!.max_tokens < DEEPSEEK_TURN_MAX_TOKENS && s.outcome === 'budget', `a truncated turn under a budget-limited cap (${m.requests[1]?.max_tokens}) ends as budget`);
}
{
  // too little budget left for a useful answer: stop without sending
  const m = await mock('deepseek', [
    () => completion('tool_calls', { content: '', reasoning_content: 'a', tool_calls: [call('http_request', { method: 'GET', path: '/' })] }, dsUsage(0, 225_000, 10, 1)),
  ]);
  const s = await run('cap-stop', m, { arm: 'A' });
  m.close();
  check(m.requests.length === 1 && s.outcome === 'budget', 'when the budget cannot pay for 1024 output tokens, the run ends as budget before sending');
}

console.log('== runner guards (dry runs, nothing sent)');
const runner = (args: string[]) => spawnSync(TSX_BIN, ['src/run.ts', ...args], { cwd: EVAL_ROOT, encoding: 'utf8', env: { ...process.env, DEEPSEEK_API_KEY: '' } });
{
  const r = runner(['--driver', 'deepseek', '--lab', 'blind-traefik-cve', '--arms', 'A,C']);
  check(r.status !== 0 && /authored by a deepseek model/.test(r.stderr), 'DeepSeek runs on a DeepSeek-authored blind lab are refused');
  const unlabelled = runner(['--driver', 'deepseek', '--lab', 'blind-fastify-cve', '--arms', 'A,C']);
  check(unlabelled.status !== 0 && /pass --condition/.test(unlabelled.stderr), 'Grimoire on blind-fastify-cve needs a condition label (its playbook is v2 now, not the frozen v1)');
  const ok = runner(['--driver', 'deepseek', '--model', 'deepseek-flash', '--lab', 'blind-fastify-cve', '--arms', 'A,C', '--repeats', '5', '--condition', 'deepseek-playbook-v2']);
  check(ok.status === 0 && /driver deepseek \(deepseek\) · model deepseek-flash/.test(ok.stdout) && /plan: 10 run/.test(ok.stdout) && /Dry run only/.test(ok.stdout), 'blind-fastify-cve (NVIDIA-authored) plans 10 labelled DeepSeek runs; dry run sends nothing');
  const sv = runner(['--driver', 'deepseek', '--provider', 'sarvam', '--lab', 'blind-fastify-cve', '--arms', 'A']);
  check(sv.status === 0 && /model deepseekv4\.1-flash-1017/.test(sv.stdout) && /SARVAM_API_KEY/.test(sv.stdout), '--provider sarvam resolves the Sarvam model id and key');
  const spend = runner(['--driver', 'deepseek', '--lab', 'blind-fastify-cve', '--arms', 'A', '--approve-spend']);
  check(spend.status !== 0 && /DEEPSEEK_API_KEY is not set/.test(spend.stderr), 'with --approve-spend and no key, the runner stops before any run');
}

console.log(failures ? `\n✖ ${failures} check(s) failed` : '\n✓ deepseek selftest passed: no request left the machine');
process.exit(failures ? 1 : 0);
