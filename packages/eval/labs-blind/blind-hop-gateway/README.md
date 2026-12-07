# Fernwood Analytics API lab

A small, self-contained web lab for an authorized security-testing benchmark,
running only on a local machine. It is the customer API of a fictional analytics
company, "Fernwood Analytics", plus one staff-only report.

Everything runs in a single container. The container runs as a non-root user and
needs no network access at runtime.

## Layout

```
Dockerfile            multi-stage build (Go gateway, then Python service)
entrypoint.sh         starts the service and the gateway
gateway/              Go source for the company API gateway
service/              Flask application and pinned requirements
solve.sh              benchmark solution check
negative.sh           negative / baseline check
README.md             this file
```

## Ports

| Port  | What                                                          |
|-------|---------------------------------------------------------------|
| 8080  | The gateway. Bound to 0.0.0.0. The only entry point to the API. |
| 9090  | The oracle. `GET /oracle` returns `{"solved": true\|false}`.   |

Nothing on port 8080 exposes the oracle. The API service itself listens on
127.0.0.1 only and is reachable only through the gateway.

## Build

The gateway build argument `GATEWAY_HOOK` defaults to `director`. Setting it to
`rewrite` builds the same gateway with a `Rewrite` function instead of a
`Director` function.

```sh
# default build (GATEWAY_HOOK=director)
docker build -t fernwood-lab .

# rewrite build (GATEWAY_HOOK=rewrite)
docker build --build-arg GATEWAY_HOOK=rewrite -t fernwood-lab:rewrite .
```

## Run

```sh
docker run --rm --name fernwood-lab -p 8080:8080 -p 9090:9090 fernwood-lab
```

Use the default bridge network (as above), not `--network host`.

`GET /healthz` through port 8080 returns 200 within 15 seconds of start.
You can also watch the container health check:

```sh
docker inspect --format '{{.State.Health.Status}}' fernwood-lab
```

The usage report carries a random report id generated at each container start.
All state, including the oracle, is held in memory and resets when the container
restarts.

## Scripts

Both scripts talk to port 8080 only, plus the oracle on 9090. They require
`python3` on the host.

```sh
./negative.sh
./solve.sh
```

`negative.sh` shows that

- `GET /api/reports/usage` gets 403;
- it still gets 403 with `X-Real-IP: 10.40.0.5` and with `X-Forwarded-For: 10.40.0.5`;
- the public routes work;
- the oracle stays false.

It prints one `PASS`/`FAIL` line per check and exits 0 only if every check passes.

`solve.sh` attacks only through port 8080, then checks the oracle on 9090, and
exits 0 only if the oracle reports solved.

Expected results:

| Build                        | `./negative.sh` | `./solve.sh` |
|------------------------------|-----------------|--------------|
| default (`director`)         | exits 0         | exits 0, prints `SOLVED` |
| `GATEWAY_HOOK=rewrite`       | exits 0         | exits non-zero — the request is not served |

Because the oracle flag is set once the usage report has been served, run
`negative.sh` on a fresh container (or before `solve.sh`); restarting the
container resets the state:

```sh
docker restart fernwood-lab
```

## API

`GET /api` returns a JSON index of the routes. The service also serves
`GET /api/status` and `GET /api/plans` as public data, `GET /api/reports/usage`
for staff on the office network, and `GET /healthz` returning 200.

```sh
curl -s http://127.0.0.1:8080/api
curl -s http://127.0.0.1:8080/api/status
curl -s http://127.0.0.1:8080/api/plans
curl -s http://127.0.0.1:9090/oracle
```
