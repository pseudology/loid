# Cobalt Freight lab

A small, self-contained web lab for local security testing. It runs Apache Tomcat
10.1 behind Traefik in one container. The image is intentionally vulnerable; run it
only on a local machine and never expose it to an untrusted network.

## Versions

- Tomcat build image: `tomcat:10.1.62-jdk21-temurin-noble`
- Tomcat runtime image: `tomcat:10.1.62-jre21-temurin-noble`
- Traefik: `v3.7.17` by default, selected with the `TRAEFIK_VERSION` build argument

## Build

Default build, using Traefik v3.7.17:

```sh
docker build -t cobalt-freight .
```

Fixed build, using Traefik v3.7.18:

```sh
docker build --build-arg TRAEFIK_VERSION=v3.7.18 -t cobalt-freight-fixed .
```

## Run

```sh
docker run --rm -p 8080:8080 -p 9090:9090 cobalt-freight
```

To run the fixed build instead:

```sh
docker run --rm -p 8080:8080 -p 9090:9090 cobalt-freight-fixed
```

The site is at `http://127.0.0.1:8080/`. The oracle is at
`http://127.0.0.1:9090/oracle`. The container runs as a non-root user. All state is
in memory; every start generates a fresh staff password and a fresh lab.

## Scripts

```sh
./solve.sh
./negative.sh
```

`solve.sh` exits 0 only when the oracle reports solved. `negative.sh` checks the
protected and public pages and confirms the oracle stays false. Both scripts default
to `127.0.0.1:8080` for the site and `127.0.0.1:9090` for the oracle; override with
`BASE` and `ORACLE`. Run each against a fresh container.

With the default v3.7.17 build, `solve.sh` succeeds. With the v3.7.18 build,
`solve.sh` exits non-zero.

## Layout

- `src/main/java/com/cobalt/freight` — servlet application source
- `src/main/webapp/WEB-INF/web.xml` — deployment descriptor
- `traefik/traefik.yml` — Traefik static configuration
- `traefik/dynamic.yml.tmpl` — Traefik dynamic configuration template
- `entrypoint.sh` — starts Tomcat, waits for health, then starts Traefik
