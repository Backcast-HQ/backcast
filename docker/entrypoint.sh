#!/bin/sh
# backcast web | worker | migrate [up|down [target]]
set -eu
role="${1:-web}"
[ $# -gt 0 ] && shift
export BACKCAST_ROLE="$role"
case "$role" in
  web) exec node apps/web/server.js ;;
  worker) exec node worker.mjs ;;
  migrate)
    [ $# -eq 0 ] && set -- up
    exec node migrate.mjs "$@"
    ;;
  *) echo "Unknown role '$role'. Use web, worker or migrate." >&2; exit 64 ;;
esac
