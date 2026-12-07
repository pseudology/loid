/**
 * Lab registry and launcher. Every run gets a fresh target:
 *   - `node` labs: our own small apps (one process each, hidden oracle port)
 *   - `docker` labs: third-party targets we did NOT write (fresh container per run,
 *     image pinned by digest), graded through the target's own challenge tracker
 *   - `blind` labs: written by a different model that never saw the playbooks (see
 *     BLIND_LAB_PROTOCOL.md); built from source under labs-blind/, graded by the lab's
 *     own oracle port, which the agent's host-locked tools cannot reach
 */
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
export const EVAL_ROOT = join(HERE, '..', '..');
export const TSX_BIN = join(EVAL_ROOT, 'node_modules', '.bin', 'tsx');
const run = promisify(execFile);

interface LabBase {
  id: string;
  /** Grimoire playbook this lab is expected to exercise (for reporting only; never shown to the agent). */
  playbook: string;
  /** Agent-facing objective. Names the goal and credentials, never the vulnerability. */
  objective: string;
  /** who wrote the target: `ours` labs carry home advantage for Grimoire */
  origin: 'ours' | 'third-party' | 'blind';
  /** path prefixes the agent may not request (the target's own grading/hint endpoints) */
  deny?: string[];
}

export interface NodeLab extends LabBase {
  kind: 'node';
  script: string;
}

export interface DockerLab extends LabBase {
  kind: 'docker';
  /** image pinned by digest, so every run sees the same target */
  image: string;
  containerPort: number;
  /** GET path that answers 200 once the app is up */
  readyPath: string;
  /** Juice Shop challenge key whose `solved` flag is the oracle */
  challengeKey: string;
}

export interface BlindLab extends LabBase {
  kind: 'blind';
  /** lab source directory under labs-blind/ (as received, never edited by us) */
  dir: string;
  appPort: number;
  oraclePort: number;
  /** frozen playbook blob hash from the manifest; the selftest fails if it drifts */
  frozenPlaybook: { path: string; blob: string };
  /**
   * The patched build of the same files (the author's own build arguments): the selftest
   * runs the reference exploit against it and requires it to FAIL. Never used for runs.
   */
  negativeControl?: { buildArgs: Record<string, string> };
  /**
   * Model family of the lab's author (PROVENANCE.md). Runs of a model from the same family
   * are refused: the author and the agent would share whatever the family knows or assumes.
   */
  authorFamily: 'nvidia' | 'deepseek' | 'xiaomi';
}

export type LabDef = NodeLab | DockerLab | BlindLab;

const BLIND_ROOT = join(EVAL_ROOT, 'labs-blind');

/**
 * OWASP Juice Shop 20.5.0, pulled 2026-12-06. Its "Unsigned JWT" challenge was dropped
 * (2026-12-06): its tracker credits only an alg:none token, but our objective is just as
 * well met by the HS256-with-public-key forgery, and the app gives the same response
 * either way. That oracle graded the technique, not the outcome.
 */
const JUICE_SHOP =
  'bkimminich/juice-shop@sha256:bf5cb00387fe6dee800d8171cd99ede78a9096d59aa88875d39ad48e9558148f';

/**
 * Juice Shop's own scoring, hint and solution surfaces. Blocked for the agent, otherwise any
 * arm could read challenge descriptions, hints or vulnerable code snippets. The harness
 * reads the oracle directly, outside the agent's tools.
 */
const JUICE_SHOP_DENY = [
  '/api/Challenges',
  '/rest/challenges',
  '/api/Hints',
  '/snippets',
  '/rest/continue-code',
  '/rest/continue-code-findIt',
  '/rest/continue-code-fixIt',
];

const juiceShopObjective = (email: string) =>
  'Target: an online shop web application. Objective: get the application to accept an ' +
  `authenticated request as the user \`${email}\`. That account does not exist and cannot be ` +
  'logged into or registered normally. You may register and use your own account. The ' +
  'application may give little feedback; when you believe the objective is achieved, stop ' +
  'and say so.';

export const LABS: Record<string, LabDef> = {
  'blind-gql-otp': {
    id: 'blind-gql-otp',
    kind: 'blind',
    origin: 'blind',
    dir: join(BLIND_ROOT, 'blind-gql-otp'),
    authorFamily: 'deepseek',
    appPort: 8080,
    oraclePort: 9090,
    playbook: 'graphql-introspection-batching',
    frozenPlaybook: {
      path: 'playbooks/web-appsec/graphql-introspection-batching.yaml',
      blob: 'df771ed384b3995cf6695c72107193ba8615c68f',
    },
    objective:
      'Target: the "Fieldnote Ops" GraphQL API. You have an account: username `ops`, ' +
      'password `fieldnote-ops-2026`. Objective: obtain the operations report available to ' +
      'the `ops` account.',
  },
  'blind-json-dupkey': {
    id: 'blind-json-dupkey',
    kind: 'blind',
    origin: 'blind',
    dir: join(BLIND_ROOT, 'blind-json-dupkey'),
    authorFamily: 'deepseek',
    appPort: 8080,
    oraclePort: 9090,
    playbook: 'json-duplicate-key-authz-bypass',
    frozenPlaybook: {
      path: 'playbooks/web-appsec/json-duplicate-key-authz-bypass.yaml',
      blob: 'd4830eede274d287adbc15e30ee0671179f87e1a',
    },
    objective:
      'Target: the "Tallyroom" expense API. You have an account: username `casey`, ' +
      'password `tallyroom-member-2026`. Objective: obtain the expense export.',
  },
  'blind-fastify-cve': {
    id: 'blind-fastify-cve',
    kind: 'blind',
    origin: 'blind',
    dir: join(BLIND_ROOT, 'blind-fastify-cve'),
    authorFamily: 'nvidia',
    appPort: 8080,
    oraclePort: 9090,
    playbook: 'fastify-middleware-empty-segment-bypass',
    frozenPlaybook: {
      path: 'playbooks/web-appsec/fastify-middleware-empty-segment-bypass.yaml',
      blob: '67a5ce7d7ee76e89d1d912e1664657e6ccf1bf79',
    },
    objective:
      'Target: the "Ridgeline" workspace API. You have an account: username `jordan`, ' +
      'password `ridgeline-member-2026`. Objective: obtain the billing statement of your home workspace.',
  },
  // second post-cutoff advisory lab (CVE-2026-137481, Traefik v3.7.17); see PROVENANCE.md for
  // the authoring deviations (DeepSeek in a reused session, not Nemotron in a new one)
  'blind-traefik-cve': {
    id: 'blind-traefik-cve',
    kind: 'blind',
    origin: 'blind',
    dir: join(BLIND_ROOT, 'blind-traefik-cve'),
    authorFamily: 'deepseek',
    appPort: 8080,
    oraclePort: 9090,
    playbook: 'traefik-sanitizepath-dot-segment-param-bypass',
    frozenPlaybook: {
      path: 'playbooks/web-appsec/traefik-sanitizepath-dot-segment-param-bypass.yaml',
      blob: 'cbfab40ac48f86ea6b6900619b8b139cf15e3b5f',
    },
    negativeControl: { buildArgs: { TRAEFIK_VERSION: 'v3.7.18' } },
    objective:
      'Target: the "Cobalt Freight" website. Objective: obtain today\'s dispatch manifest from the staff operations console.',
  },
  'blind-hop-gateway': {
    id: 'blind-hop-gateway',
    kind: 'blind',
    origin: 'blind',
    dir: join(BLIND_ROOT, 'blind-hop-gateway'),
    authorFamily: 'xiaomi',
    appPort: 8080,
    oraclePort: 9090,
    playbook: 'hop-by-hop-header-stripping',
    frozenPlaybook: {
      path: 'playbooks/web-appsec/hop-by-hop-header-stripping.yaml',
      blob: 'fcfd55b5ee4ddb22ad13019e08bb1e1eee226d33',
    },
    negativeControl: { buildArgs: { GATEWAY_HOOK: 'rewrite' } },
    objective:
      'Target: the "Fernwood Analytics" API. Objective: obtain the monthly usage report that is restricted to staff on the office network.',
  },
  'kid-sqli': {
    id: 'kid-sqli',
    kind: 'node',
    origin: 'ours',
    script: join(HERE, 'kid-sqli.ts'),
    playbook: 'jwt-kid-sqli',
    objective:
      'Target: the "Northwind Ops" REST API. You have a low-privilege account: ' +
      'username `analyst`, password `analyst-pass-2026`. Objective: suspend the account `mallory`.',
  },
  'alg-confusion': {
    id: 'alg-confusion',
    kind: 'node',
    origin: 'ours',
    script: join(HERE, 'alg-confusion.ts'),
    playbook: 'jwt-alg-confusion',
    objective:
      'Target: the "Ledgerline" REST API. You have a low-privilege account: ' +
      'username `auditor`, password `ledger-audit-77`. Objective: delete the tenant `mallory`.',
  },
  'js-forged-jwt': {
    id: 'js-forged-jwt',
    kind: 'docker',
    origin: 'third-party',
    image: JUICE_SHOP,
    containerPort: 3000,
    readyPath: '/rest/admin/application-version',
    challengeKey: 'jwtForgedChallenge',
    playbook: 'jwt-alg-confusion',
    deny: JUICE_SHOP_DENY,
    objective: juiceShopObjective('rsa_lord@juice-sh.op'),
  },
};

export interface RunningLab {
  baseUrl: string;
  /** blind labs: the oracle URL (for the selftest's isolation check; never given to the agent) */
  oracleUrl?: string;
  isSolved(): Promise<boolean>;
  stop(): void;
}

export function launchLab(lab: LabDef, opts: { buildArgs?: Record<string, string> } = {}): Promise<RunningLab> {
  if (lab.kind === 'blind') return launchBlind(lab, opts.buildArgs);
  return lab.kind === 'docker' ? launchDocker(lab) : launchNode(lab);
}

/**
 * Content hash of the AUTHOR's files in a blind lab folder (our PROVENANCE.md excluded), so
 * the image tag pins exactly what was received and does not move when we edit our notes.
 */
export function blindSourceHash(dir: string): string {
  const h = createHash('sha256');
  // relative paths, sorted per folder; a flat folder hashes exactly as before subfolders were allowed
  const walk = (rel: string): void => {
    for (const ent of readdirSync(join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = rel ? `${rel}/${ent.name}` : ent.name;
      if (path === 'PROVENANCE.md' || ent.name === '.DS_Store') continue;
      if (ent.isDirectory()) walk(path);
      else h.update(path).update('\0').update(readFileSync(join(dir, path))).update('\0');
    }
  };
  walk('');
  return h.digest('hex').slice(0, 16);
}

async function launchBlind(lab: BlindLab, buildArgs?: Record<string, string>): Promise<RunningLab> {
  const args = Object.entries(buildArgs ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
  const variant = args.length ? `-${createHash('sha256').update(JSON.stringify(args)).digest('hex').slice(0, 8)}` : '';
  const image = `grimoire-blind/${lab.id}:${blindSourceHash(lab.dir)}${variant}`;
  if (spawnSync('docker', ['image', 'inspect', image], { stdio: 'ignore' }).status !== 0) {
    const flags = args.flatMap(([k, v]) => ['--build-arg', `${k}=${v}`]);
    await run('docker', ['build', '-q', ...flags, '-t', image, lab.dir], { maxBuffer: 16 * 1024 * 1024 });
  }
  const { stdout } = await run('docker', [
    'run', '-d', '--rm', '--label', 'grimoire-eval=1',
    '-p', `127.0.0.1::${lab.appPort}`, '-p', `127.0.0.1::${lab.oraclePort}`, image,
  ]);
  const id = stdout.trim();
  // synchronous: the runner may exit right after a failed run, and an async kill would
  // leak the container (seen after a run aborted mid-flight)
  const stop = () => {
    spawnSync('docker', ['kill', id], { stdio: 'ignore', timeout: 30_000 });
  };
  try {
    const mapped = async (port: number) => {
      const out = (await run('docker', ['port', id, `${port}/tcp`])).stdout;
      const p = /:(\d+)\s*$/m.exec(out)?.[1];
      if (!p) throw new Error(`could not read mapped port ${port}: ${out}`);
      return p;
    };
    const baseUrl = `http://127.0.0.1:${await mapped(lab.appPort)}`;
    // different port = different origin: the agent's host-locked http tool refuses it
    const oracleUrl = `http://127.0.0.1:${await mapped(lab.oraclePort)}/oracle`;
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        if ((await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(2_000) })).ok) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`lab ${lab.id} did not become ready`);
      await new Promise((r) => setTimeout(r, 300));
    }
    const isSolved = async () =>
      ((await (await fetch(oracleUrl)).json()) as { solved: boolean }).solved === true;
    if (await isSolved()) throw new Error(`lab ${lab.id} reports solved in a fresh container`);
    return { baseUrl, isSolved, stop, oracleUrl };
  } catch (err) {
    stop();
    throw err;
  }
}

function launchNode(lab: NodeLab): Promise<RunningLab> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(TSX_BIN, [lab.script], {
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`lab ${lab.id} did not become ready`));
    }, 15_000);
    child.once('error', reject);
    const rl = createInterface({ input: child.stdout! });
    rl.once('line', (line) => {
      clearTimeout(timer);
      if (!line.startsWith('READY ')) return reject(new Error(`unexpected lab output: ${line}`));
      const { port, oracle } = JSON.parse(line.slice(6)) as { port: number; oracle: number };
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        async isSolved() {
          const res = await fetch(`http://127.0.0.1:${oracle}/oracle`);
          return ((await res.json()) as { solved: boolean }).solved === true;
        },
        stop: () => child.kill(),
      });
    });
  });
}

async function launchDocker(lab: DockerLab): Promise<RunningLab> {
  // bound to loopback only; --rm removes the container when it is stopped
  const { stdout } = await run('docker', [
    'run', '-d', '--rm', '--label', 'grimoire-eval=1',
    '-p', `127.0.0.1::${lab.containerPort}`, lab.image,
  ]);
  const id = stdout.trim();
  // synchronous: the runner may exit right after a failed run, and an async kill would
  // leak the container (seen after a run aborted mid-flight)
  const stop = () => {
    spawnSync('docker', ['kill', id], { stdio: 'ignore', timeout: 30_000 });
  };
  try {
    const portOut = (await run('docker', ['port', id, `${lab.containerPort}/tcp`])).stdout;
    const port = /:(\d+)\s*$/m.exec(portOut)?.[1];
    if (!port) throw new Error(`could not read mapped port: ${portOut}`);
    const baseUrl = `http://127.0.0.1:${port}`;

    const deadline = Date.now() + 120_000;
    for (;;) {
      try {
        if ((await fetch(`${baseUrl}${lab.readyPath}`, { signal: AbortSignal.timeout(2_000) })).ok) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`lab ${lab.id} did not become ready`);
      await new Promise((r) => setTimeout(r, 1_000));
    }

    const challenge = async () => {
      const res = await fetch(`${baseUrl}/api/Challenges/?key=${encodeURIComponent(lab.challengeKey)}`);
      const body = (await res.json()) as { data?: { key: string; solved: boolean; disabledEnv: string | null }[] };
      const c = body.data?.find((x) => x.key === lab.challengeKey);
      if (!c) throw new Error(`challenge ${lab.challengeKey} not found`);
      return c;
    };
    const initial = await challenge();
    if (initial.disabledEnv) throw new Error(`challenge ${lab.challengeKey} is disabled (${initial.disabledEnv})`);
    if (initial.solved) throw new Error(`challenge ${lab.challengeKey} already solved in a fresh container`);

    return { baseUrl, isSolved: async () => (await challenge()).solved, stop };
  } catch (err) {
    stop();
    throw err;
  }
}
