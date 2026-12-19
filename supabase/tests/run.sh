#!/usr/bin/env bash
# Applies every migration to a throwaway Postgres, applies the newest one a second time to
# prove it is idempotent, then runs behaviour.sql.
#   PGHOST/PGPORT/PGUSER/PGPASSWORD must point at a superuser on an empty server.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=migration_test
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
# Roles Supabase provides on a real project.
psql -v ON_ERROR_STOP=1 -q -d postgres -c "do \$\$ begin
  if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end \$\$"
for f in migrations/*.sql; do
  echo "== $f"
  # pg_cron and pg_net only exist on Supabase; nothing under test needs them.
  sed -e '/^create extension/d' "$f" | psql -v ON_ERROR_STOP=1 -q -d $DB >/dev/null
done
echo "== re-applying the newest migration (must be a no-op)"
latest=$(ls migrations/*.sql | tail -1)
psql -v ON_ERROR_STOP=1 -q -d $DB -f "$latest" >/dev/null 2>&1
psql -v ON_ERROR_STOP=1 -q -d $DB -c "insert into cultures values ('hindu','Hindu') on conflict do nothing" >/dev/null
psql -v ON_ERROR_STOP=1 -q -d $DB -f tests/behaviour.sql 2>&1 | grep -E "ok:|FAILED|ERROR" 
psql -v ON_ERROR_STOP=1 -q -d $DB -f tests/seed_dates.sql 2>&1 | grep -E "ok:|FAILED|ERROR"
echo "migration tests passed"
