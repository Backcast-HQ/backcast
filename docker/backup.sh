#!/bin/sh
# Runs in the compose `backup` service: a pg_dump every 24 hours into /backups, keeping the
# newest 14 dumps. Connection settings come from PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
set -u
# Dumps hold every workspace's data: readable by this user only.
umask 077
KEEP=14
while true; do
  file="/backups/backcast-$(date +%Y%m%d-%H%M).dump"
  if pg_dump --format=custom --file="$file"; then
    echo "backup: wrote $file"
    ls -1t /backups/backcast-*.dump | tail -n +$((KEEP + 1)) | while read -r old; do
      rm -f -- "$old"
    done
  else
    echo "backup: pg_dump failed" >&2
  fi
  sleep 86400
done
