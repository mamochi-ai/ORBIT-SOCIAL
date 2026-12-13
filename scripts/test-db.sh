#!/usr/bin/env bash
# マイグレーションをローカルの Postgres 16 で検証する（Supabase 不要）
set -euo pipefail
BIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
DIR=$(mktemp -d)
PORT=${PGPORT_TEST:-54329}
trap '"$BIN/pg_ctl" -D "$DIR" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
if [ "$(id -u)" = "0" ]; then RUN="runuser -u postgres --"; chown postgres "$DIR"; else RUN=""; fi
$RUN "$BIN/initdb" -D "$DIR" -U postgres -A trust >/dev/null
$RUN "$BIN/pg_ctl" -D "$DIR" -o "-p $PORT -k $DIR -c listen_addresses=''" -l "$DIR/log" start >/dev/null
PSQL="psql -h $DIR -p $PORT -U postgres -v ON_ERROR_STOP=1 -q -X"
$PSQL -c "create database orbit"
$PSQL -d orbit -f tests/db/supabase-stub.sql
for f in supabase/migrations/*.sql; do $PSQL -d orbit -f "$f"; done
$PSQL -d orbit -f tests/db/checks.sql
