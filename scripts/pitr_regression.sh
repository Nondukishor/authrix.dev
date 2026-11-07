#!/bin/sh
# Execute inside a disposable, network-isolated PostgreSQL 17 container as postgres.
set -eu
umask 077
work=$(mktemp -d)
primary="$work/primary"
backup="$work/backup"
restored="$work/restored"
incomplete="$work/incomplete"
mkdir "$work/wal" "$work/empty" "$work/socket"
export PGHOST="$work/socket" PGUSER=postgres PGDATABASE=postgres
trap 'for directory in "$primary" "$restored" "$incomplete"; do pg_ctl -D "$directory" -m immediate stop >/dev/null 2>&1 || true; done; rm -rf "$work"' EXIT

postgres --version
initdb -D "$primary" --auth-local=trust --auth-host=reject >/dev/null
cat >> "$primary/postgresql.conf" <<CONF
listen_addresses = ''
unix_socket_directories = '$PGHOST'
archive_mode = on
archive_command = 'test ! -e "$work/wal/%f" && cp "%p" "$work/wal/%f"'
CONF
pg_ctl -D "$primary" -l "$work/primary.log" -w start
sql() { psql -X -qAt -v ON_ERROR_STOP=1 -c "$1"; }
sql 'CREATE TABLE recovery_fixture (id integer PRIMARY KEY, revoked boolean NOT NULL); INSERT INTO recovery_fixture VALUES (1, false);'
pg_basebackup --pgdata="$backup" --wal-method=none --checkpoint=fast
pg_verifybackup --no-parse-wal "$backup"

sql 'UPDATE recovery_fixture SET revoked=true WHERE id=1;'
sql "SELECT pg_create_restore_point('identity_recovery_target');" >/dev/null
sql 'DELETE FROM recovery_fixture WHERE id=1;'
test "$(sql 'SELECT count(*) FROM recovery_fixture')" = 0
segment=$(sql 'SELECT pg_walfile_name(pg_current_wal_insert_lsn());')
sql 'SELECT pg_switch_wal();' >/dev/null
attempt=0
until [ -f "$work/wal/$segment" ] && [ -f "$primary/pg_wal/archive_status/$segment.done" ]; do
    attempt=$((attempt + 1))
    [ "$attempt" -lt 45 ] || { echo 'WAL archive timeout' >&2; exit 1; }
    sleep 1
done
pg_ctl -D "$primary" -m fast -w stop
# Fencing in this exercise is an explicit stop of the only source primary.
if pg_isready -q; then echo 'Source still accepting connections' >&2; exit 1; fi

prepare_restore() {
    cp -R "$backup" "$1"
    touch "$1/recovery.signal"
    cat >> "$1/postgresql.conf" <<CONF
archive_mode = off
restore_command = 'cp "$2/%f" "%p"'
recovery_target_name = 'identity_recovery_target'
recovery_target_action = 'promote'
CONF
}
prepare_restore "$incomplete" "$work/empty"
if pg_ctl -D "$incomplete" -l "$work/incomplete.log" -t 15 -w start; then
    echo 'Recovery unexpectedly started without archived WAL' >&2
    exit 1
fi
grep -E 'could not locate required checkpoint record' "$work/incomplete.log" || { cat "$work/incomplete.log"; exit 1; }
echo 'PASS: recovery with missing WAL failed before serving'

prepare_restore "$restored" "$work/wal"
started=$(date +%s)
pg_ctl -D "$restored" -l "$work/restored.log" -t 30 -w start || { cat "$work/restored.log"; exit 1; }
test "$(sql 'SELECT pg_is_in_recovery()')" = f
test "$(sql 'SELECT id, revoked FROM recovery_fixture')" = '1|t'
sql 'INSERT INTO recovery_fixture VALUES (2, false);'
test "$(sql 'SELECT count(*) FROM recovery_fixture')" = 2
echo "PASS: fenced source, replayed post-backup revocation, excluded later deletion, and accepted writes after promotion"
echo "Local restore startup and validation seconds: $(($(date +%s) - started))"
