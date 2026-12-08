#!/usr/bin/env bash
# Runs the database privacy tests against a throwaway database.
# Needs a reachable PostgreSQL 15+ and psql. Configure with PG* variables
# (PGHOST, PGPORT, PGUSER, PGPASSWORD); defaults to the local socket.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="secondhome_test_$$"
psql -q -X -v ON_ERROR_STOP=1 -d postgres -c "create database $DB" >/dev/null
trap 'psql -q -X -d postgres -c "drop database if exists $DB" >/dev/null' EXIT
run() { psql -q -X -v ON_ERROR_STOP=1 -d "$DB" -f "$1" >/dev/null; }
run supabase/tests/00_local_stubs.sql
for m in supabase/migrations/*.sql; do run "$m"; done
psql -q -X -v ON_ERROR_STOP=1 -d "$DB" -At -f supabase/tests/privacy_test.sql | grep -v "^$" | tail -n 1
