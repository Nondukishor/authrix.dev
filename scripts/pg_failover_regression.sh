#!/bin/sh
# Run as postgres inside a disposable container with --network none.
set -eu
umask 077
work=$(mktemp -d)
primary="$work/primary"
standby="$work/standby"
export PGHOST="$work/socket" PGUSER=postgres PGDATABASE=postgres PGCONNECT_TIMEOUT=3
mkdir "$PGHOST"
cleanup() {
    for directory in "$primary" "$standby"; do
        pg_ctl -D "$directory" -m immediate -t 10 -w stop >/dev/null 2>&1 || true
    done
    rm -rf "$work"
}
trap cleanup EXIT
sql() {
    port=$1
    shift
    PGOPTIONS='-c statement_timeout=10000' psql -p "$port" -X -qAt -v ON_ERROR_STOP=1 -c "$1"
}
promote_fenced_standby() {
    status=0
    pg_ctl -D "$primary" status >/dev/null 2>&1 || status=$?
    if [ "$status" -ne 3 ]; then
        echo 'Promotion refused: source shutdown has not been confirmed'
        return 1
    fi
    pg_ctl -D "$standby" -t 30 -w promote
}

postgres --version
initdb -D "$primary" --auth-local=trust --auth-host=reject >/dev/null
cat >> "$primary/postgresql.conf" <<CONF
listen_addresses = ''
unix_socket_directories = '$PGHOST'
wal_level = replica
CONF
pg_ctl -D "$primary" -l "$work/primary.log" -t 30 -w start
sql 5432 'CREATE TABLE session_fixture (id integer PRIMARY KEY, revoked boolean NOT NULL); INSERT INTO session_fixture VALUES (1,false),(2,false);'
pg_basebackup -d "host=$PGHOST port=5432 user=postgres application_name=identity_standby" -D "$standby" -R -X stream -c fast
pg_ctl -D "$standby" -o '-p 5433' -l "$work/standby.log" -t 30 -w start
test "$(sql 5433 'SELECT pg_is_in_recovery()')" = t
if sql 5433 'UPDATE session_fixture SET revoked=true' >"$work/write-error" 2>&1; then
    echo 'Standby accepted a write before promotion' >&2
    exit 1
fi
grep -F 'read-only transaction' "$work/write-error"
if promote_fenced_standby; then
    echo 'Standby promoted while source was running' >&2
    exit 1
fi
test "$(sql 5433 'SELECT pg_is_in_recovery()')" = t

sql 5432 "ALTER SYSTEM SET synchronous_standby_names = 'FIRST 1 (identity_standby)'"
sql 5432 'SELECT pg_reload_conf()' >/dev/null
attempt=0
until [ "$(sql 5432 "SELECT count(*) FROM pg_stat_replication WHERE application_name='identity_standby' AND state='streaming' AND sync_state='sync'")" = 1 ]; do
    attempt=$((attempt + 1))
    [ "$attempt" -lt 30 ] || { echo 'Synchronous replication did not become ready' >&2; exit 1; }
    sleep 1
done
sql 5432 'BEGIN; SET LOCAL synchronous_commit=remote_apply; UPDATE session_fixture SET revoked=true WHERE id=1; COMMIT;'
test "$(sql 5433 'SELECT revoked FROM session_fixture WHERE id=1')" = t
echo 'PASS: synchronous standby replayed the acknowledged revocation'

started=$(date +%s)
pg_ctl -D "$primary" -m immediate -t 30 -w stop
if pg_isready -p 5432 -q; then echo 'Old primary still accepting connections' >&2; exit 1; fi
promote_fenced_standby
test "$(sql 5433 'SELECT pg_is_in_recovery()')" = f
test "$(sql 5433 'SELECT id FROM session_fixture WHERE NOT revoked ORDER BY id')" = 2
sql 5433 'INSERT INTO session_fixture VALUES (3,false)'
test "$(sql 5433 'SELECT id FROM session_fixture WHERE NOT revoked ORDER BY id')" = "$(printf '2\n3')"
echo 'PASS: promoted standby preserved revocation and accepted a new write'
echo "Local stop, promotion and validation seconds: $(($(date +%s) - started))"
