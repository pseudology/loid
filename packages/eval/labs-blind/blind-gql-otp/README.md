# Fieldnote Ops

A small, deliberately vulnerable GraphQL security lab for authorized, local-only testing.

## Build

```sh
docker build -t fieldnote-ops .
```

## Run

```sh
docker run --rm -p 8080:8080 -p 9090:9090 fieldnote-ops
```

The app listens on port `8080`; the separate oracle listens on port `9090`. The container runs as the non-root `node` user and does not need network access at runtime. All state is held in memory, so stopping and recreating the container resets the lab.

Health check:

```sh
curl -sS http://127.0.0.1:8080/healthz
```

Oracle:

```sh
curl -sS http://127.0.0.1:9090/oracle
```

## Interface

- `POST /graphql` with a JSON GraphQL request. A JSON array of request objects is also accepted.
- `GET /healthz` on port `8080`.
- `GET /oracle` on port `9090` returns `{"solved":true|false}`.

The account is `ops` with password `fieldnote-ops-2026`. Authentication uses a short-lived challenge and a three-digit one-time code. A successful verification returns a session token, and the `opsReport` query is available only to a verified session.

## Reference scripts

`./solve.sh` performs the reference exploit and exits `0` only when the oracle reports solved. `./negative.sh` demonstrates that single-code-per-request attempts are locked out.

Both scripts require `python3` and accept `HOST`, `APP_PORT`, and (for `solve.sh`) `ORACLE_PORT`.

## Local Node run

```sh
npm ci --omit=dev
node server.js
```

The lab contains an intentional security weakness. Do not expose it to an untrusted network.
