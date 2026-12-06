// Build the publishable package: dist/server.js (the CLI), dist/index.js (library) and
// dist/kb-bundle.json. @grimoire/schema is bundled in; the MCP SDK and zod stay dependencies.
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const bundle = join(root, 'kb-bundle.json');
if (!existsSync(bundle)) throw new Error('kb-bundle.json is missing: run `pnpm validate` first');

rmSync(join(here, 'dist'), { recursive: true, force: true });
mkdirSync(join(here, 'dist'));
const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['@modelcontextprotocol/server', '@modelcontextprotocol/server/*', 'zod'],
  logLevel: 'warning',
};
// server.ts starts with its own #!/usr/bin/env node line, which esbuild keeps
await build({ ...common, entryPoints: [join(here, 'src', 'server.ts')], outfile: join(here, 'dist', 'server.js') });
await build({ ...common, entryPoints: [join(here, 'src', 'index.ts')], outfile: join(here, 'dist', 'index.js') });
copyFileSync(bundle, join(here, 'dist', 'kb-bundle.json'));
for (const f of ['LICENSE']) copyFileSync(join(root, f), join(here, f));
console.log('built dist/server.js, dist/index.js, dist/kb-bundle.json');
