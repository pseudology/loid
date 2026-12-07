#!/bin/sh
set -eu

PASSWORD="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32)"
HASH="$(printf '%s\n' "$PASSWORD" | htpasswd -nBi staff | cut -d: -f2)"
sed "s|__STAFF_HASH__|$HASH|g" /etc/traefik/dynamic.yml.tmpl > /etc/traefik/dynamic.yml
chmod 0600 /etc/traefik/dynamic.yml

/usr/local/tomcat/bin/catalina.sh run &
TOMCAT_PID=$!

i=0
while [ "$i" -lt 60 ]; do
  if curl -fsS --noproxy '*' http://127.0.0.1:8081/healthz >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 0.25
done
if ! curl -fsS --noproxy '*' http://127.0.0.1:8081/healthz >/dev/null 2>&1; then
  echo "application did not start" >&2
  kill "$TOMCAT_PID" 2>/dev/null || true
  exit 1
fi

exec traefik --configFile=/etc/traefik/traefik.yml
