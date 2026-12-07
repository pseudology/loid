/**
 * The three arms. They differ ONLY in which knowledge tools are attached:
 *   A  bare      — base toolkit only
 *   B  hacktricks — + @zebbern/hacktricks-mcp (pinned 0.5.8, bundled offline index)
 *   C  grimoire   — + our local stdio MCP server (kb_search / kb_match_surface / kb_get_playbook)
 *
 * The API's MCP connector only accepts remote URLs, so the harness is the MCP client:
 * it spawns each stdio server, lists its tools, exposes them as ordinary tools and
 * forwards calls.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { EVAL_ROOT } from './labs/index.ts';
import { capResult, type ToolOutcome } from './tools.ts';

export type ArmId = 'A' | 'B' | 'C';

/**
 * A tool as the eval defines it, independent of any model provider: every driver gets the
 * same names, descriptions and JSON Schemas, converted to its API's shape at the edge.
 */
export interface ToolDef {
  name: string;
  description: string;
  /** JSON Schema of the tool's input object */
  parameters: Record<string, unknown>;
}

/** Anthropic Messages API shape. */
export const toAnthropicTool = (t: ToolDef): Anthropic.Tool => ({
  name: t.name,
  description: t.description,
  input_schema: t.parameters as Anthropic.Tool.InputSchema,
});

/** OpenAI-compatible chat-completions shape (used by the DeepSeek driver). */
export const toOpenAITool = (t: ToolDef) => ({
  type: 'function' as const,
  function: { name: t.name, description: t.description, parameters: t.parameters },
});

export interface McpSpec {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** expose only these tools (undefined = all) */
  allow?: string[];
}

const REPO_ROOT = join(EVAL_ROOT, '..', '..');
const require = createRequire(import.meta.url);

function hacktricksSpec(): McpSpec {
  const pkgJson = require.resolve('@zebbern/hacktricks-mcp/package.json');
  return {
    command: process.execPath,
    args: [join(dirname(pkgJson), 'dist', 'main.js')],
    // pinned index: never refresh over the network, so every run sees the same corpus
    env: { HACKTRICKS_OFFLINE: '1', NODE_NO_WARNINGS: '1' },
    allow: ['hacktricks_search', 'hacktricks_get_toc', 'hacktricks_get_page'],
  };
}

function grimoireSpec(): McpSpec {
  const mcpDir = join(REPO_ROOT, 'packages', 'mcp');
  return {
    command: join(mcpDir, 'node_modules', '.bin', 'tsx'),
    args: [join(mcpDir, 'src', 'server.ts')],
    cwd: mcpDir,
  };
}

/** `label` doubles as the MCP server name (Claude Code tools appear as mcp__<label>__<tool>). */
export const ARMS: Record<ArmId, { label: string; mcp?: () => McpSpec }> = {
  A: { label: 'bare' },
  B: { label: 'hacktricks', mcp: hacktricksSpec },
  C: { label: 'grimoire', mcp: grimoireSpec },
};

/** Every tool a server offers, ignoring `allow` (the Claude Code driver must deny the rest). */
export async function listServerTools(spec: McpSpec): Promise<string[]> {
  const transport = new StdioClientTransport({
    command: spec.command,
    args: spec.args,
    cwd: spec.cwd,
    env: { ...getDefaultEnvironment(), ...spec.env },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'grimoire-eval', version: '0.1.0' });
  await client.connect(transport);
  try {
    return (await client.listTools()).tools.map((t) => t.name);
  } finally {
    await client.close();
  }
}

export interface KnowledgeTools {
  tools: ToolDef[];
  has(name: string): boolean;
  call(name: string, input: unknown): Promise<ToolOutcome>;
  close(): Promise<void>;
}

const NONE: KnowledgeTools = {
  tools: [],
  has: () => false,
  call: async (name) => ({ text: `unknown tool ${name}`, isError: true }),
  close: async () => {},
};

export async function connectArm(arm: ArmId): Promise<KnowledgeTools> {
  const factory = ARMS[arm].mcp;
  if (!factory) return NONE;
  const spec = factory();
  const transport = new StdioClientTransport({
    command: spec.command,
    args: spec.args,
    cwd: spec.cwd,
    env: { ...getDefaultEnvironment(), ...spec.env },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'grimoire-eval', version: '0.1.0' });
  await client.connect(transport);

  const listed = (await client.listTools()).tools.filter((t) => !spec.allow || spec.allow.includes(t.name));
  const tools: ToolDef[] = listed.map((t) => ({
    name: t.name,
    description: t.description ?? '',
    parameters: t.inputSchema as Record<string, unknown>,
  }));
  const names = new Set(tools.map((t) => t.name));

  return {
    tools,
    has: (name) => names.has(name),
    async call(name, input) {
      try {
        const res = await client.callTool({ name, arguments: (input ?? {}) as Record<string, unknown> });
        const text = (res.content ?? [])
          .map((c) => (c.type === 'text' ? c.text : `[${c.type} content omitted]`))
          .join('\n');
        return { text: capResult(text), isError: res.isError === true };
      } catch (err) {
        return { text: `error: ${(err as Error).message}`, isError: true };
      }
    },
    close: () => client.close(),
  };
}
