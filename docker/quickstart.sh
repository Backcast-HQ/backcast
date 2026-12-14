#!/bin/bash
# Quick start: Postgres, migrations, the worker and the web app in one container. Everything,
# including generated passwords and the master key, lives in the /data volume.
set -euo pipefail

DATA=/data
PGDATA="$DATA/postgres"
SECRETS="$DATA/secrets.env"
umask 077

random() { node -e "process.stdout.write(require('node:crypto').randomBytes($1).toString('$2'))"; }

if [ ! -f "$SECRETS" ]; then
  {
    echo "OWNER_PASSWORD=$(random 24 hex)"
    echo "APP_PASSWORD=$(random 24 hex)"
    echo "SYSTEM_PASSWORD=$(random 24 hex)"
    echo "MASTER_KEY=$(random 32 base64)"
    echo "AUTH_SECRET=$(random 32 hex)"
  } > "$SECRETS.tmp"
  mv "$SECRETS.tmp" "$SECRETS"
  echo "backcast: generated passwords and a master key in $SECRETS (back it up with your data)"
fi
# shellcheck source=/dev/null
. "$SECRETS"
# Installs from before sign-in existed have no auth secret yet.
if [ -z "${AUTH_SECRET:-}" ]; then
  AUTH_SECRET="$(random 32 hex)"
  echo "AUTH_SECRET=$AUTH_SECRET" >> "$SECRETS"
fi

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  printf '%s' "$OWNER_PASSWORD" > "$DATA/.pwfile"
  initdb -D "$PGDATA" -U backcast_owner --pwfile="$DATA/.pwfile" -E UTF8 --locale=C.UTF-8 \
    --auth-local=scram-sha-256 --auth-host=scram-sha-256 > /dev/null
  rm -f "$DATA/.pwfile"
fi

pg_ctl -D "$PGDATA" -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories=$DATA" \
  -l "$DATA/postgres.log" -w start > /dev/null
export PGPASSWORD="$OWNER_PASSWORD"
if ! psql -h 127.0.0.1 -U backcast_owner -d postgres -tAc "select 1 from pg_database where datname = 'backcast'" | grep -q 1; then
  createdb -h 127.0.0.1 -U backcast_owner backcast
fi
unset PGPASSWORD

DATABASE_ADMIN_URL="postgres://backcast_owner:$OWNER_PASSWORD@127.0.0.1:5432/backcast" \
  BACKCAST_APP_DB_PASSWORD="$APP_PASSWORD" BACKCAST_SYSTEM_DB_PASSWORD="$SYSTEM_PASSWORD" \
  node migrate.mjs up

export DATABASE_URL="postgres://backcast_app:$APP_PASSWORD@127.0.0.1:5432/backcast"
export BACKCAST_MASTER_KEY="${BACKCAST_MASTER_KEY:-$MASTER_KEY}"
# The web app signs people in and the worker's dispatcher finds due syncs as the system role
# (ADR 0007, 0008). Only the web app gets the auth secret.
system_url="postgres://backcast_system:$SYSTEM_PASSWORD@127.0.0.1:5432/backcast"
web_auth_secret="${BACKCAST_AUTH_SECRET:-$AUTH_SECRET}"
unset OWNER_PASSWORD APP_PASSWORD SYSTEM_PASSWORD MASTER_KEY AUTH_SECRET BACKCAST_AUTH_SECRET

pids=()
stop() {
  for pid in "${pids[@]}"; do kill -TERM "$pid" 2> /dev/null || true; done
  wait || true
  pg_ctl -D "$PGDATA" -m fast -w stop > /dev/null || true
}
trap 'stop; exit 0' TERM INT

# The quick start shows the demo workspace unless BACKCAST_DEMO=off is passed. Both processes need
# it: the worker loads the demo, and the web app offers "Open the demo workspace".
export BACKCAST_DEMO="${BACKCAST_DEMO:-on}"
BACKCAST_ROLE=worker DATABASE_SYSTEM_URL="$system_url" node worker.mjs &
pids+=($!)
BACKCAST_ROLE=web DATABASE_SYSTEM_URL="$system_url" BACKCAST_AUTH_SECRET="$web_auth_secret" \
  node apps/web/server.js &
pids+=($!)
echo "backcast: open http://localhost:3000"

# If either process exits, stop everything and fail, so Docker can restart the container.
set +e
wait -n
status=$?
echo "backcast: a process exited unexpectedly (status $status); stopping" >&2
stop
exit $((status == 0 ? 1 : status))
