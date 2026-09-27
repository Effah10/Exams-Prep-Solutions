#!/usr/bin/env bash
# CI only: applies held-back migrations (each in its own transaction, in version order,
# up to and including $1) to the LOCAL Supabase stack once Storage has initialised.
set -euo pipefail

upto="$1"
url="${EPS_LOCAL_SUPABASE_DB_URL:?}"
held="${HELD:?}"

case "$url" in
  *@127.0.0.1:*|*@localhost:*) ;;
  *) echo "Refusing non-local database URL" >&2; exit 1 ;;
esac

for i in $(seq 1 60); do
  ready=$(psql "$url" -tAc "select count(*) from information_schema.columns
    where table_schema = 'storage' and table_name = 'buckets'
      and column_name in ('public', 'file_size_limit', 'allowed_mime_types')")
  if [ "$ready" = "3" ]; then break; fi
  sleep 2
done
if [ "$ready" != "3" ]; then echo "Storage schema did not initialise" >&2; exit 1; fi
echo "Storage schema ready"

for f in $(ls "$held"/*.sql | sort); do
  v=$(basename "$f" | cut -c1-14)
  if [ "$v" \> "$upto" ]; then continue; fi
  echo "Applying $(basename "$f")"
  psql "$url" -v ON_ERROR_STOP=1 --single-transaction -q -f "$f"
done
