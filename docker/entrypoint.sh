#!/bin/sh
# backcast web | worker | migrate [up|down [target]] | retention --dry-run | rewrap-keys | --version
set -eu
role="${1:-web}"
[ $# -gt 0 ] && shift
if [ "$role" = "--version" ]; then
  echo "${BACKCAST_VERSION:-dev}"
  exit 0
fi
export BACKCAST_ROLE="$role"
case "$role" in
  web) exec node apps/web/server.js ;;
  worker) exec node worker.mjs ;;
  migrate)
    [ $# -eq 0 ] && set -- up
    exec node migrate.mjs "$@"
    ;;
  retention) exec node retention.mjs "$@" ;;
  rewrap-keys) exec node rewrap-keys.mjs "$@" ;;
  *) echo "Unknown role '$role'. Use web, worker, migrate, retention or rewrap-keys." >&2; exit 64 ;;
esac
