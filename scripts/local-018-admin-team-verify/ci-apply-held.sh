#!/usr/bin/env bash
# CI only: applies held-back migrations (each in its own transaction, in version order,
# up to and including $1) to the LOCAL Supabase stack once Storage has initialised.
set -euo pipefail

upto="$1"
after="${2:-00000000000000}"
url="${EPS_LOCAL_SUPABASE_DB_URL:?}"
held="${HELD:?}"

case "$url" in
  *@127.0.0.1:*|*@localhost:*) ;;
  *) echo "Refusing non-local database URL" >&2; exit 1 ;;
esac

ready=""
for i in $(seq 1 60); do
  if ready=$(PGCONNECT_TIMEOUT=3 psql "$url" -v ON_ERROR_STOP=1 -tAc "select count(*) from information_schema.columns
    where table_schema = 'storage' and table_name = 'buckets'
      and column_name in ('public', 'file_size_limit', 'allowed_mime_types')") && [ "$ready" = "3" ]; then
    break
  fi
  sleep 2
done
if [ "$ready" != "3" ]; then echo "Local PostgreSQL or the required Storage schema did not become ready" >&2; exit 1; fi
echo "Storage schema ready"

for f in $(ls "$held"/*.sql | sort); do
  v=$(basename "$f" | cut -c1-14)
  if [ "$v" \> "$upto" ] || [[ "$v" < "$after" || "$v" == "$after" ]]; then continue; fi
  name=$(basename "$f" .sql)
  if ! [[ "$v" =~ ^[0-9]{14}$ && "$name" =~ ^[A-Za-z0-9_]+$ ]]; then
    echo "Unexpected migration filename: $f" >&2
    exit 1
  fi
  echo "Applying $(basename "$f")"
  if [[ "${EPS_RECORD_HELD_MIGRATIONS:-0}" == 1 ]]; then
    psql "$url" -v ON_ERROR_STOP=1 --single-transaction -q -f "$f" \
      -c "insert into supabase_migrations.schema_migrations(version, name) values ('$v', '${name:15}')"
  else
    psql "$url" -v ON_ERROR_STOP=1 --single-transaction -q -f "$f"
  fi
done
