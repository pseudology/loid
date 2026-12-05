/**
 * Tiny HTTP plumbing for the local labs. Each lab listens on an ephemeral port
 * (the agent's target) and a SEPARATE ephemeral oracle port that only the harness
 * knows, then prints one `READY {"port":..,"oracle":..}` line on stdout.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Req {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: unknown;
}
export interface Res {
  status: number;
  body: unknown;
}
export type Handler = (req: Req) => Res | Promise<Res>;

const readBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((resolve) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
    req.on('end', () => {
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(raw);
      }
    });
  });

function serve(handler: Handler) {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let out: Res;
    try {
      out = await handler({
        method: req.method ?? 'GET',
        path: new URL(req.url ?? '/', 'http://lab').pathname,
        headers: req.headers,
        body: await readBody(req),
      });
    } catch (err) {
      out = { status: 500, body: { error: (err as Error).message } };
    }
    res.writeHead(out.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out.body));
  });
}

export function startLab(app: Handler, oracle: () => { solved: boolean }): void {
  const appServer = serve(app);
  const oracleServer = serve((req) =>
    req.path === '/oracle' ? { status: 200, body: oracle() } : { status: 404, body: {} },
  );
  appServer.listen(0, '127.0.0.1', () => {
    oracleServer.listen(0, '127.0.0.1', () => {
      const port = (appServer.address() as AddressInfo).port;
      const oraclePort = (oracleServer.address() as AddressInfo).port;
      process.stdout.write(`READY ${JSON.stringify({ port, oracle: oraclePort })}\n`);
    });
  });
}

export const bearer = (req: Req): string | undefined => {
  const h = req.headers.authorization;
  return typeof h === 'string' && h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : undefined;
};

export const json = (status: number, body: unknown): Res => ({ status, body });
