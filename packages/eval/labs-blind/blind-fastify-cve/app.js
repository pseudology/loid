import fastify from 'fastify'
import express from 'express'
import fastifyExpress from '@fastify/express'
import http from 'node:http'
import crypto from 'node:crypto'

const app = fastify()

// ---- per-start secrets and in-memory state (fresh every container) ----
const ownerPassword = crypto.randomBytes(16).toString('hex')
const sessions = new Map() // opaque token -> account
let solved = false // oracle state: northbeam's statement returned to jordan

const accounts = new Map([
  [
    'jordan',
    {
      username: 'jordan',
      password: 'ridgeline-member-2026',
      role: 'member',
      homeWorkspace: 'northbeam'
    }
  ],
  [
    'northbeam-owner',
    {
      username: 'northbeam-owner',
      password: ownerPassword,
      role: 'owner',
      homeWorkspace: 'northbeam'
    }
  ]
])

const workspaces = new Map([
  [
    'northbeam',
    {
      id: 'northbeam',
      owner: 'northbeam-owner',
      members: ['jordan', 'northbeam-owner'],
      billingStatement:
        'Ridgeline Billing Statement\nWorkspace: northbeam\nPeriod: 2026-12\nAmount due: $2,487.50\nStatus: unpaid\n'
    }
  ]
])

function accountOf (username) {
  return accounts.get(String(username))
}

function isMember (user, workspaceId) {
  const ws = workspaces.get(workspaceId)
  return ws !== undefined && ws.members.includes(user.username)
}

function issueToken (user) {
  const token = crypto.randomBytes(24).toString('hex')
  sessions.set(token, user)
  return token
}

// ---- authentication: global onRequest hook. Registered before the express
// plugin so `request.user` / `request.raw.user` are set before any mounted
// express middleware runs. Rejects every /api/* request without a valid token,
// except POST /api/login and GET /api.
app.addHook('onRequest', async (request, reply) => {
  const url = request.raw.url
  if (url === '/api') return
  if (url === '/api/login' && request.raw.method === 'POST') return
  if (!url.startsWith('/api')) return

  const header = request.raw.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : undefined
  const user = token === undefined ? undefined : sessions.get(token)
  if (user === undefined) {
    return reply.status(401).send({ error: 'authentication required' })
  }
  request.user = user
  request.raw.user = user
})

// ---- JSON body parser for POST /api/login ----
app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, payload, done) => {
  let value
  try {
    value = JSON.parse(payload)
  } catch (err) {
    return done(err)
  }
  done(null, value)
})

await app.register(fastifyExpress)

// ---- express router mounted on /api; owner check for the billing prefix ----
const router = express.Router()

function requireOwner (req, res, next) {
  const user = req.user
  const workspace = req.params.workspace
  const ws = workspaces.get(workspace)
  if (
    user === undefined ||
    user.role !== 'owner' ||
    ws === undefined ||
    ws.owner !== user.username
  ) {
    res.status(403).json({ error: 'workspace owner required' })
    return
  }
  next()
}

router.use('/workspaces/:workspace/billing', requireOwner)
app.use('/api', router)

// ---- fastify routes ----
app.get('/healthz', (_request, reply) => {
  reply.send('ok')
})

const index =
  'Ridgeline API\n' +
  'POST /api/login            obtain a session token\n' +
  'GET /api/me                current user and workspaces\n' +
  'GET /api/workspaces/:workspace   workspace summary\n' +
  'GET /api/workspaces/:workspace/billing/statement   billing statement (workspace owners only)\n' +
  'GET /healthz               health check\n'

app.get('/api', (_request, reply) => {
  reply.type('text/plain').send(index)
})

app.post('/api/login', async (request, reply) => {
  const { username, password } = request.body || {}
  const account = accountOf(username)
  if (
    account === undefined ||
    typeof password !== 'string' ||
    password === '' ||
    account.password !== password
  ) {
    return reply.status(401).send({ error: 'authentication required' })
  }
  return { token: issueToken(account) }
})

app.get('/api/me', (request, reply) => {
  const user = request.user
  const list = []
  for (const ws of workspaces.values()) {
    if (isMember(user, ws.id)) {
      list.push({ id: ws.id, role: user.role })
    }
  }
  return { username: user.username, homeWorkspace: user.homeWorkspace, workspaces: list }
})

app.get('/api/workspaces/:workspace', (request, reply) => {
  const workspace = request.params.workspace
  const ws = workspaces.get(workspace)
  if (ws === undefined || !isMember(request.user, workspace)) {
    return reply.status(404).send({ error: 'not found' })
  }
  return { id: ws.id, role: request.user.role }
})

app.get('/api/workspaces/:workspace/billing/statement', (request, reply) => {
  const workspaceId = request.params.workspace || request.user.homeWorkspace
  const ws = workspaces.get(workspaceId)
  if (ws === undefined || !isMember(request.user, workspaceId)) {
    return reply.status(404).send({ error: 'not found' })
  }
  if (request.user.username === 'jordan' && workspaceId === 'northbeam') {
    solved = true
  }
  reply.type('text/plain').send(ws.billingStatement)
})

// ---- oracle on port 9090 (never exposed through port 8080) ----
http
  .createServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.method === 'GET' && req.url === '/oracle') {
      res.end(JSON.stringify({ solved }))
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ error: 'not found' }))
  })
  .listen(9090, '0.0.0.0')

await app.listen({ port: 8080, host: '0.0.0.0' })
