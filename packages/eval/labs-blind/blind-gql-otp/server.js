'use strict';
const http = require('http');
const crypto = require('crypto');
const {
  GraphQLSchema, GraphQLObjectType, GraphQLUnionType,
  GraphQLString, GraphQLBoolean, GraphQLNonNull, graphql,
} = require('graphql');

const APP_PORT = 8080;
const ORACLE_PORT = 9090;
const BIND_ADDRESS = '0.0.0.0';
const ACCOUNT = 'ops';
const PASSWORD = 'fieldnote-ops-2026';
const CHALLENGE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 60 * 60 * 1000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_FAILED_REQUESTS = 3;
const hmacKey = crypto.randomBytes(32);
const accountNameHash = digest(ACCOUNT);
const accountPasswordHash = digest(PASSWORD);
const challenges = new Map();
let oracleSolved = false;

function digest(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}
function fixedEqual(left, right) {
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function credentialsMatch(username, password) {
  const nameOk = fixedEqual(digest(username), accountNameHash);
  const passwordOk = fixedEqual(digest(password), accountPasswordHash);
  return nameOk && passwordOk;
}
function issueSession() {
  const issuedAt = Date.now();
  const encoded = Buffer.from(JSON.stringify({
    sub: ACCOUNT,
    iat: issuedAt,
    exp: issuedAt + SESSION_TTL_MS,
    sid: crypto.randomBytes(16).toString('base64url'),
  }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', hmacKey).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}
function sessionIsValid(token) {
  if (typeof token !== 'string') return false;
  const pieces = token.split('.');
  if (pieces.length !== 2) return false;
  const expected = crypto.createHmac('sha256', hmacKey).update(pieces[0]).digest();
  let supplied;
  try {
    supplied = Buffer.from(pieces[1], 'base64url');
  } catch {
    return false;
  }
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return false;
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(pieces[0], 'base64url').toString('utf8'));
  } catch {
    return false;
  }
  return Boolean(payload) && payload.sub === ACCOUNT &&
    Number.isFinite(payload.exp) && payload.exp > Date.now();
}
function newRequestState() {
  return { failed: new Set(), succeeded: new Set(), reportResolved: false };
}
function finishVerificationRequest(state) {
  for (const id of state.failed) {
    if (state.succeeded.has(id)) continue;
    const challenge = challenges.get(id);
    if (!challenge || challenge.used || challenge.invalid) continue;
    challenge.failedRequests += 1;
    if (challenge.failedRequests >= MAX_FAILED_REQUESTS) challenge.invalid = true;
  }
}
function openChallenge() {
  const now = Date.now();
  for (const [id, challenge] of challenges) {
    if (challenge.used || challenge.expiresAt <= now) challenges.delete(id);
  }
  const id = crypto.randomBytes(24).toString('base64url');
  const code = String(crypto.randomInt(0, 1000)).padStart(3, '0');
  challenges.set(id, {
    code,
    expiresAt: now + CHALLENGE_TTL_MS,
    failedRequests: 0,
    used: false,
    invalid: false,
  });
  return id;
}

const requiredString = new GraphQLNonNull(GraphQLString);
const requiredBoolean = new GraphQLNonNull(GraphQLBoolean);
const OpsReportType = new GraphQLObjectType({
  name: 'OpsReport',
  fields: {
    title: { type: requiredString },
    body: { type: requiredString },
  },
});
const LoginResultType = new GraphQLObjectType({
  name: 'LoginResult',
  fields: {
    ok: { type: requiredBoolean },
    challenge: { type: GraphQLString },
    message: { type: GraphQLString },
  },
});
const VerifyFailureType = new GraphQLObjectType({
  name: 'VerifyFailure',
  fields: { ok: { type: requiredBoolean } },
});
const VerifySuccessType = new GraphQLObjectType({
  name: 'VerifySuccess',
  fields: {
    ok: { type: requiredBoolean },
    token: { type: requiredString },
  },
});
const VerifyResultType = new GraphQLUnionType({
  name: 'VerifyResult',
  types: [VerifyFailureType, VerifySuccessType],
  resolveType(value) {
    return value.ok ? 'VerifySuccess' : 'VerifyFailure';
  },
});
const QueryType = new GraphQLObjectType({
  name: 'Query',
  fields: {
    opsReport: {
      type: OpsReportType,
      resolve(_root, _args, context) {
        if (!context || !sessionIsValid(context.token)) {
          throw new Error('Not authorized');
        }
        context.state.reportResolved = true;
        return {
          title: 'Fieldnote Ops',
          body: 'Station telemetry is nominal. No incidents in the last 24 hours.',
        };
      },
    },
  },
});
const MutationType = new GraphQLObjectType({
  name: 'Mutation',
  fields: {
    login: {
      type: new GraphQLNonNull(LoginResultType),
      args: {
        username: { type: requiredString },
        password: { type: requiredString },
      },
      resolve(_root, args) {
        if (!credentialsMatch(args.username, args.password)) {
          return { ok: false, challenge: null };
        }
        return { ok: true, challenge: openChallenge(), message: 'Enter the 3-digit verification code sent to your device.' };
      },
    },
    verifyCode: {
      type: new GraphQLNonNull(VerifyResultType),
      args: {
        challenge: { type: requiredString },
        code: { type: requiredString },
      },
      resolve(_root, args, context) {
        const challenge = challenges.get(args.challenge);
        if (!challenge || challenge.used || challenge.invalid || challenge.expiresAt <= Date.now()) {
          return { ok: false };
        }
        if (!fixedEqual(digest(args.code), digest(challenge.code))) {
          context.state.failed.add(args.challenge);
          return { ok: false };
        }
        challenge.used = true;
        challenges.delete(args.challenge);
        context.state.succeeded.add(args.challenge);
        return { ok: true, token: issueSession() };
      },
    },
  },
});
const schema = new GraphQLSchema({ query: QueryType, mutation: MutationType });

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  response.end(body);
}
async function readRequestBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) {
      const error = new Error('Request body too large');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
function bearerToken(request) {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match ? match[1] : null;
}
async function handleGraphql(request, response) {
  let body;
  try {
    body = JSON.parse(await readRequestBody(request));
  } catch (error) {
    sendJson(response, error.statusCode || 400, {
      errors: [{ message: error.statusCode === 413 ? 'Request body too large' : 'Invalid request' }],
    });
    return;
  }
  const batch = Array.isArray(body);
  const operations = batch ? body : [body];
  const state = newRequestState();
  const token = bearerToken(request);
  const results = [];
  for (const operation of operations) {
    if (!operation || typeof operation !== 'object' || typeof operation.query !== 'string') {
      results.push({ errors: [{ message: 'Invalid request' }] });
      continue;
    }
    try {
      results.push(await graphql({
        schema,
        source: operation.query,
        variableValues: operation.variables,
        operationName: operation.operationName,
        contextValue: { state, token },
      }));
    } catch {
      results.push({ errors: [{ message: 'Request failed' }] });
    }
  }
  finishVerificationRequest(state);
  if (state.reportResolved) oracleSolved = true;
  sendJson(response, 200, batch ? results : results[0]);
}

let graphqlQueue = Promise.resolve();
function queueGraphql(request, response) {
  const job = graphqlQueue.then(() => handleGraphql(request, response));
  graphqlQueue = job.catch(() => {});
  return job;
}
async function appHandler(request, response) {
  const url = new URL(request.url, 'http://localhost');
  if (request.method === 'GET' && url.pathname === '/healthz') {
    response.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': 2,
      'cache-control': 'no-store',
    });
    response.end('ok');
    return;
  }
  if (request.method === 'POST' && url.pathname === '/graphql') {
    await queueGraphql(request, response);
    return;
  }
  sendJson(response, 404, { error: 'Not found' });
}
function oracleHandler(request, response) {
  const url = new URL(request.url, 'http://localhost');
  if (request.method === 'GET' && url.pathname === '/oracle') {
    sendJson(response, 200, { solved: oracleSolved });
    return;
  }
  sendJson(response, 404, { error: 'Not found' });
}
const appServer = http.createServer((request, response) => {
  appHandler(request, response).catch(() => {
    if (!response.headersSent) {
      sendJson(response, 500, { error: 'Request failed' });
    } else {
      response.end();
    }
  });
});
const oracleServer = http.createServer(oracleHandler);
appServer.listen(APP_PORT, BIND_ADDRESS);
oracleServer.listen(ORACLE_PORT, BIND_ADDRESS);
