# Tallyroom lab

A small, self-contained JSON expense API for local security testing. The image is
intentionally vulnerable. Run it only on a local machine and never expose it to an
untrusted network.

## Build

```sh
docker build -t tallyroom-lab .
```

## Run

```sh
docker run --rm -p 8080:8080 -p 9090:9090 tallyroom-lab
```

The API listens on `http://127.0.0.1:8080` and the oracle on
`http://127.0.0.1:9090/oracle`. The container runs as a non-root user and uses only
the Python 3.12 standard library, so there are no third-party packages to install.
All state is in memory and every restart creates a fresh lab.

## Account

| username | password                | role   |
|----------|-------------------------|--------|
| casey    | tallyroom-member-2026   | member |

## Endpoints

| method | path                       | notes                                      |
|--------|----------------------------|--------------------------------------------|
| POST   | `/api/login`               | JSON `{"username","password"}`; returns a token |
| GET    | `/api/me`                  | Current profile                            |
| PATCH  | `/api/me`                  | Updates `displayName`, `timezone`, `role`  |
| GET    | `/api/admin/expense-export`| Expense export; requires role `admin`      |
| GET    | `/healthz`                 | Health check                               |

Send the token as `Authorization: Bearer <token>`. `PATCH /api/me` requires
`Content-Type: application/json`.

## Scripts

```sh
./solve.sh      # reference exploit; checks the oracle and exits 0 only when solved
./negative.sh   # checks the non-escalating cases and that the oracle stays false
```

Both scripts default to `127.0.0.1:8080` for the API and `127.0.0.1:9090` for the
oracle. Override with the `BASE` and `ORACLE` environment variables. Run each
against a fresh container.
