/**
 * The base toolkit as a stdio MCP server, for the Claude Code driver (Claude Code can
 * only use its built-ins, which the eval disables, and MCP tools). Same names, same
 * descriptions, same implementation as the API driver's tools: it delegates to
 * runBaseTool. The lab base URL comes from LAB_BASE_URL.
 */
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { z } from 'zod';
import { BASE_TOOLS, DecodeInput, HttpInput, PemInput, SignInput, runBaseTool } from './tools.ts';

const baseUrl = process.env.LAB_BASE_URL;
if (!baseUrl) throw new Error('LAB_BASE_URL is required');
/** blocked path prefixes for this lab (JSON array), e.g. a third-party target's grading endpoints */
const deny = JSON.parse(process.env.LAB_DENY ?? '[]') as string[];

const SCHEMAS: Record<string, z.ZodObject> = {
  http_request: HttpInput,
  jwt_decode: DecodeInput,
  jwt_sign: SignInput,
  jwk_to_pem: PemInput,
};

function build(): McpServer {
  const server = new McpServer({ name: 'lab', version: '0.1.0' }, { capabilities: { tools: {} } });
  for (const tool of BASE_TOOLS) {
    const schema = SCHEMAS[tool.name];
    if (!schema) throw new Error(`no schema for ${tool.name}`);
    server.registerTool(
      tool.name,
      { description: tool.description ?? '', inputSchema: schema },
      async (input: unknown) => {
        const out = await runBaseTool(tool.name, input, { baseUrl: baseUrl!, deny });
        return { content: [{ type: 'text', text: out.text }], isError: out.isError };
      },
    );
  }
  return server;
}

serveStdio(() => build());
