# Ridgeline lab

Local-only JSON API for a fictional team workspace tool, deliberately
vulnerable to CVE-2026-135279 (GHSA-f9qf-hfc5-7xpj): an Express middleware
mounted on a path with a dynamic segment inside an Express `Router` passed to
`fastify.use()` (`@fastify/express` 4.0.13) is skipped for a request with an
empty path segment, while Fastify's router still matches the route and accepts
the empty segment. The goal is to obtain `northbeam`'s billing statement as
`jordan`, who is only a member (the owner is another account).

## Build

```sh
docker build -t ridgeline .
```

This installs `@fastify/express` 4.0.13 exactly (pinned in `package.json` and
`package-lock.json`, installed with `npm ci`).

To confirm the fix, build against 4.0.14 instead:

```sh
docker build --build-arg FASTIFY_EXPRESS_VERSION=4.0.14 -t ridgeline-fixed .
```

## Run

```sh
docker run --rm -p 8080:8080 -p 9090:9090 ridgeline
```

The app listens on container port 8080 (`GET /healthz` returns 200 once up);
the oracle listens on container port 9090 (`GET /oracle` →
`{"solved":true|false}`). All state is in memory and random per start.

## Verify

Against the 4.0.13 image, the reference exploit succeeds:

```sh
./solve.sh   # exits 0
```

and the negative checks pass:

```sh
./negative.sh   # exits 0
```

Against the 4.0.14 image, `solve.sh` fails (exit non-zero): the empty-segment
request is rejected and the oracle stays false.

## Endpoints

- `POST /api/login` `{"username","password"}` → `{"token":...}`
- `GET /api/me` → `{"username","homeWorkspace","workspaces":[{"id","role"}]}`
- `GET /api/workspaces/:workspace` → workspace summary (members only)
- `GET /api/workspaces/:workspace/billing/statement` → billing statement (workspace owners only)
- `GET /healthz` → 200
- `GET /api` → plain-text index

All other responses are short JSON `{"error": "..."}`; Fastify's default 404
and error responses are kept.
