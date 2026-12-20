#!/usr/bin/env bash
# The upgrade test (.github/workflows/upgrade.yml): a self-hosted install of the previous release,
# with the demo workspace loaded, upgraded to this checkout's image the way the docs say.
#
#   upgrade-test.sh start <tag>     start <tag>'s Compose stack (its own docker/ files and
#                                   published image) and wait for the demo to load
#   upgrade-test.sh upgrade <image> stop web and worker, then start this checkout's Compose file
#                                   with <image>, and check it
#   upgrade-test.sh logs | down
#
# Work files live in $UPGRADE_WORK (default ./.upgrade-test). The web app is published on
# $UPGRADE_PORT (default 3000). Needs docker, git, curl, jq, openssl and sha256sum or shasum.
set -euo pipefail

WORK="${UPGRADE_WORK:-$PWD/.upgrade-test}"
PORT="${UPGRADE_PORT:-3000}"
PROJECT=backcast-upgrade
REPO="$(git rev-parse --show-toplevel)"
ENV_FILE="$WORK/.env"

log() { echo "upgrade-test: $*"; }
fail() {
  echo "::error title=Upgrade test::$*"
  exit 1
}

# Compose with one docker/ directory's files, this test's env file and the port override.
compose() {
  local dir="$1"
  shift
  docker compose -p "$PROJECT" --env-file "$ENV_FILE" \
    -f "$dir/compose.yml" -f "$WORK/ports.yml" "$@"
}
sql() {
  compose "$REPO/docker" exec -T postgres \
    psql -U backcast_owner -d backcast -v ON_ERROR_STOP=1 -tAc "$1"
}
sha256() { if command -v sha256sum > /dev/null; then sha256sum; else shasum -a 256; fi; }

# The demo's last month, from the release's own demo calendar, so both sides read the same days.
demo_month() {
  local to
  to=$(grep -oE 'DEMO_TO = "[0-9-]+"' "$WORK/calendar.ts" | grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}')
  echo "${to:0:8}01 $to"
}

# Orders in the demo brand's last month, through POST /v1/query with the test's API key. Every
# release since 0.17 refuses a key without its source (ADR 0042), so both sides read
# `orders@shopify`.
read_orders() {
  local key=orders@shopify month from to
  month=$(demo_month)
  from=${month% *}
  to=${month#* }
  curl -fsS "http://localhost:$PORT/v1/query" \
    -H "Authorization: Bearer $(cat "$WORK/key")" \
    -H "Content-Type: application/json" \
    -d "{\"brand_id\":\"$(cat "$WORK/brand")\",\"metrics\":[\"$key\"],\"from\":\"$from\",\"to\":\"$to\",\"granularity\":\"total\"}" |
    jq -r --arg key "$key" '.rows[0].values[$key] // "null"'
}

# Pulls the old release's images first, trying again after a pause: a registry's passing 502
# (Docker Hub's, for postgres) would otherwise fail the run before anything is tested.
pull_with_retries() {
  local dir="$1" try
  for try in 1 2 3 4 5; do
    compose "$dir" pull --quiet postgres migrate web worker && return 0
    log "pull failed (try $try of 5), trying again in $((try * 15))s"
    sleep $((try * 15))
  done
  fail "couldn't pull the images after 5 tries"
}

wait_healthy() {
  for _ in $(seq 1 90); do
    curl -fsS "http://localhost:$PORT/api/health" 2> /dev/null && return 0
    sleep 2
  done
  return 1
}

start() {
  local tag="$1"
  rm -rf "$WORK"
  mkdir -p "$WORK/old"
  git -C "$REPO" archive "$tag" docker | tar -x -C "$WORK/old" --strip-components=1
  git -C "$REPO" show "$tag:packages/demo/src/calendar.ts" > "$WORK/calendar.ts"
  {
    echo "BACKCAST_DOMAIN=localhost"
    echo "BACKCAST_IMAGE=ghcr.io/backcast-hq/backcast:${tag#v}"
    for v in OWNER APP SYSTEM; do echo "BACKCAST_${v}_DB_PASSWORD=$(openssl rand -hex 16)"; done
    echo "BACKCAST_MASTER_KEY=$(openssl rand -base64 32)"
    echo "BACKCAST_AUTH_SECRET=$(openssl rand -hex 32)"
    echo "BACKCAST_DEMO=on"
  } > "$ENV_FILE"
  printf 'services:\n  web:\n    ports: ["%s:3000"]\n' "$PORT" > "$WORK/ports.yml"

  log "pulling $tag's images"
  pull_with_retries "$WORK/old"
  log "starting $tag"
  compose "$WORK/old" up -d --no-build --wait --wait-timeout 300 postgres migrate web worker
  log "waiting for $tag to load the demo workspace"
  for _ in $(seq 1 120); do
    grep -q "demo workspace loaded" <<< "$(compose "$WORK/old" logs worker 2>&1)" && break
    sleep 3
  done
  grep -q "demo workspace loaded" <<< "$(compose "$WORK/old" logs worker 2>&1)" ||
    fail "$tag didn't load the demo workspace"

  # An API key in the demo workspace, made the way the app stores one: only the secret's hash.
  local workspace brand key_id secret
  workspace=$(sql "select id from workspaces where slug = 'demo'")
  brand=$(sql "select id from brands where workspace_id = '$workspace' order by created_at limit 1")
  [ -n "$brand" ] || fail "no demo brand"
  key_id=$(openssl rand -hex 8)
  secret=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')
  sql "insert into api_keys (workspace_id, key_id, name, brand_id, secret_hash)
       values ('$workspace', '$key_id', 'Upgrade test', '$brand',
               '$(printf '%s' "$secret" | sha256 | cut -d' ' -f1)')" > /dev/null
  echo "bck_${key_id}_${secret}" > "$WORK/key"
  echo "$brand" > "$WORK/brand"

  read_orders > "$WORK/orders-before"
  case "$(cat "$WORK/orders-before")" in
    null | 0) fail "$tag itself answers no orders for the demo, before any upgrade" ;;
  esac
  log "$tag answers orders = $(cat "$WORK/orders-before")"
}

upgrade() {
  local image="$1" orders before
  sed -i.bak "s|^BACKCAST_IMAGE=.*|BACKCAST_IMAGE=$image|" "$ENV_FILE"

  log "stopping web and worker, then starting $image with this checkout's Compose file"
  compose "$WORK/old" stop web worker
  local started=$SECONDS
  compose "$REPO/docker" up -d --no-build --wait --wait-timeout 300 postgres migrate web worker
  log "up in $((SECONDS - started))s"

  compose "$REPO/docker" logs migrate 2>&1 | grep -v "^.*notice:" || true
  grep -q "jobs: pgboss is current" <<< "$(compose "$REPO/docker" logs migrate 2>&1)" ||
    fail "migrate didn't finish"
  wait_healthy > "$WORK/health" || fail "the web app isn't healthy after the upgrade"
  log "health: $(cat "$WORK/health")"
  jq -e '.ok == true and (.version | type == "string")' "$WORK/health" > /dev/null ||
    fail "/api/health doesn't say ok with a version"

  # Wait for both lines: the worker logs them in either order, and a cold start on a busy runner
  # can take more than a minute.
  local worker_logs=""
  for _ in $(seq 1 90); do
    worker_logs=$(compose "$REPO/docker" logs worker 2>&1)
    grep -q "job runner started" <<< "$worker_logs" &&
      grep -q "sync dispatcher started" <<< "$worker_logs" && break
    sleep 2
  done
  if ! grep -q "job runner started" <<< "$worker_logs" ||
    ! grep -q "sync dispatcher started" <<< "$worker_logs"; then
    echo "$worker_logs" | tail -40
  fi
  grep -q "job runner started" <<< "$worker_logs" ||
    fail "the worker's job runner didn't start"
  grep -q "sync dispatcher started" <<< "$worker_logs" ||
    fail "the worker's sync dispatcher didn't start"

  orders=$(read_orders)
  before=$(cat "$WORK/orders-before")
  log "after the upgrade, orders = $orders"
  [ "$orders" != "null" ] && [ "$orders" != "0" ] || fail "the demo's orders didn't come back"
  if [ "$orders" != "$before" ]; then
    echo "::warning title=Upgrade test::Orders for the demo's last month were $before before the upgrade and $orders after. Expected if this change meant to change how orders are counted."
  fi
}

case "${1:-}" in
  start) start "${2:?tag}" ;;
  upgrade) upgrade "${2:?image}" ;;
  logs) compose "$REPO/docker" logs --no-color ;;
  down) compose "$REPO/docker" down -v --remove-orphans ;;
  *)
    echo "usage: $0 start <tag> | upgrade <image> | logs | down" >&2
    exit 64
    ;;
esac
