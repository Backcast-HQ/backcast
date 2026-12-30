#!/bin/bash
# Quick start: Postgres, migrations, the worker and the web app in one container. Everything,
# including generated passwords and the master key, lives in the /data volume.
set -euo pipefail

DATA=/data
PGDATA="$DATA/postgres"
SECRETS="$DATA/secrets.env"
umask 077

say() { echo "backcast: $*"; }
random() { node -e "process.stdout.write(require('node:crypto').randomBytes($1).toString('$2'))"; }

first_run=false
if [ ! -f "$SECRETS" ]; then
  first_run=true
  {
    echo "OWNER_PASSWORD=$(random 24 hex)"
    echo "APP_PASSWORD=$(random 24 hex)"
    echo "SYSTEM_PASSWORD=$(random 24 hex)"
    echo "MASTER_KEY=$(random 32 base64)"
    echo "AUTH_SECRET=$(random 32 hex)"
  } > "$SECRETS.tmp"
  mv "$SECRETS.tmp" "$SECRETS"
  say "generated database passwords, an auth secret and a master key in $SECRETS (back it up with your data)"
fi
# shellcheck source=/dev/null
. "$SECRETS"
# Installs from before sign-in existed have no auth secret yet.
if [ -z "${AUTH_SECRET:-}" ]; then
  AUTH_SECRET="$(random 32 hex)"
  echo "AUTH_SECRET=$AUTH_SECRET" >> "$SECRETS"
fi

# docker exec backcast backcast-quickstart reset-password <email>: a link that sets a new password,
# as `backcast reset-password` makes in the other image.
if [ "${1:-}" = reset-password ]; then
  shift
  DATABASE_SYSTEM_URL="postgres://backcast_system:$SYSTEM_PASSWORD@127.0.0.1:5432/backcast" \
    exec node reset-password.mjs "$@"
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
  say "created the database"
fi
unset PGPASSWORD

# migrate.mjs prints "up: <the migrations it applied>" or "up: nothing to do", then a line for the
# jobs schema. Anything else it prints (a notice about something it skipped) is passed on, except
# the notices every restart gives for tables that already exist.
migrated="$(DATABASE_ADMIN_URL="postgres://backcast_owner:$OWNER_PASSWORD@127.0.0.1:5432/backcast" \
  BACKCAST_APP_DB_PASSWORD="$APP_PASSWORD" BACKCAST_SYSTEM_DB_PASSWORD="$SYSTEM_PASSWORD" \
  node migrate.mjs up)"
grep -v -e '^up: ' -e '^jobs: ' -e '^notice: .* already exists, skipping$' <<< "$migrated" || true
applied="$(grep '^up: ' <<< "$migrated" || true)"
if [ "$applied" = "up: nothing to do" ]; then
  say "the database is up to date"
else
  count=$(($(tr -cd , <<< "$applied" | wc -c) + 1))
  say "applied $count database migration$([ "$count" = 1 ] || echo s)"
fi

export DATABASE_URL="postgres://backcast_app:$APP_PASSWORD@127.0.0.1:5432/backcast"
export BACKCAST_MASTER_KEY="${BACKCAST_MASTER_KEY:-$MASTER_KEY}"
# The web app signs people in and the worker's dispatcher finds due syncs as the system role
# (ADR 0007, 0008). Only the web app gets the auth secret.
system_url="postgres://backcast_system:$SYSTEM_PASSWORD@127.0.0.1:5432/backcast"
web_auth_secret="${BACKCAST_AUTH_SECRET:-$AUTH_SECRET}"
unset OWNER_PASSWORD APP_PASSWORD SYSTEM_PASSWORD MASTER_KEY AUTH_SECRET BACKCAST_AUTH_SECRET

pids=()
poller=""
stop() {
  for pid in "${pids[@]}" ${poller:+"$poller"}; do kill -TERM "$pid" 2> /dev/null || true; done
  wait || true
  pg_ctl -D "$PGDATA" -m fast -w stop > /dev/null || true
}
trap 'stop; exit 0' TERM INT

# The quick start shows the demo workspace unless BACKCAST_DEMO=off is passed. Both processes need
# it: the worker loads the demo, and the web app offers "Open the demo workspace".
export BACKCAST_DEMO="${BACKCAST_DEMO:-on}"
BACKCAST_ROLE=worker DATABASE_SYSTEM_URL="$system_url" node worker.mjs &
pids+=($!)
say "started the worker"
BACKCAST_ROLE=web DATABASE_SYSTEM_URL="$system_url" BACKCAST_AUTH_SECRET="$web_auth_secret" \
  node apps/web/server.js &
pids+=($!)
say "started the web app"
if [ "$BACKCAST_DEMO" = on ]; then
  say "demo workspace on: the worker loads it in the background the first time, in a minute or two"
else
  say "demo workspace off"
fi

# Says "ready" once the web app answers, the same check as the image's HEALTHCHECK. The address is
# BACKCAST_BASE_URL, which the docs ask people to set when they publish another port.
ready_timeout=180
address="${BACKCAST_BASE_URL:-http://localhost:3000}"
case "${BACKCAST_VERSION:-dev}" in
  [0-9]*) version="v$BACKCAST_VERSION" ;;
  *) version="${BACKCAST_VERSION:-dev}" ;;
esac
deadline=$((SECONDS + ready_timeout))
(
  answered=true
  until node -e "fetch('http://127.0.0.1:3000/api/health', { signal: AbortSignal.timeout(3000) })
    .then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))" 2> /dev/null; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      say "not ready: the web app didn't answer within $ready_timeout seconds. See docker logs backcast" >&2
      answered=false
      break
    fi
    sleep 1
  done
  if [ "$answered" = true ]; then
    if [ "$first_run" = true ]; then
      # The web app printed the first account's one-time setup code above, on startup.
      say "ready ($version). Open $address and create the first account with the setup code above."
    else
      say "ready ($version). Open $address"
    fi
  fi
  # The documented command follows this log until the line above, and `docker logs -f` only notices
  # its reader has gone at its next write. This line is that write, so the command ends at once.
  sleep 2
  say "running in the background. docker stop backcast stops it"
) &
poller=$!

# If either process exits, stop everything and fail, so Docker can restart the container.
set +e
wait -n "${pids[@]}"
status=$?
say "stopped: a process exited unexpectedly (status $status)" >&2
stop
exit $((status == 0 ? 1 : status))
