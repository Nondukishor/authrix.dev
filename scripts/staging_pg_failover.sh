#!/bin/sh
# Disposable local staging. Only --api publishes ephemeral loopback database ports.
set -eu
image=postgres:17-alpine
prefix="identity-stage-$(openssl rand -hex 8)"
network="$prefix"
primary="$prefix-primary"
standby="$prefix-standby"
POSTGRES_PASSWORD=$(openssl rand -hex 32)
PGPASSWORD=$POSTGRES_PASSWORD
export POSTGRES_PASSWORD PGPASSWORD
api_mode=${1:-}
api_pid=
work=
if [ "$api_mode" = --api ]; then
    work=$(mktemp -d)
fi
cleanup() {
    if [ -n "$api_pid" ]; then
        touch "$work/aborted"
    fi
    docker rm -fv "$standby" "$primary" >/dev/null 2>&1 || true
    docker network rm "$network" >/dev/null 2>&1 || true
    if [ -n "$api_pid" ]; then wait "$api_pid" || true; fi
    if [ -n "$work" ]; then rm -rf "$work"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker image inspect "$image" --format '{{index .RepoDigests 0}}'
if [ "$api_mode" = --api ]; then
    docker network create "$network" >/dev/null
    set -- -p 127.0.0.1::5432
else
    docker network create --internal "$network" >/dev/null
    set --
fi
docker run --pull never -d --name "$primary" --network "$network" --network-alias primary \
    "$@" -e POSTGRES_PASSWORD -e POSTGRES_HOST_AUTH_METHOD=scram-sha-256 "$image" >/dev/null
docker run --pull never -d --name "$standby" --network "$network" --network-alias standby \
    "$@" --entrypoint sleep "$image" infinity >/dev/null

sql() {
    target=$1
    shift
    docker exec -u postgres -e PGPASSWORD -e PGCONNECT_TIMEOUT=2 \
        -e 'PGOPTIONS=-c statement_timeout=10000' "$standby" \
        psql -w -X -qAt -v ON_ERROR_STOP=1 "$target" -c "$1"
}
leader='host=primary user=postgres dbname=postgres'
replica='host=standby user=postgres dbname=postgres'
writer='host=primary,standby user=postgres dbname=postgres target_session_attrs=read-write'
attempt=0
until sql "$leader" 'SELECT 1' >/dev/null 2>&1; do
    attempt=$((attempt + 1))
    [ "$attempt" -lt 30 ] || { echo 'Primary readiness timeout' >&2; exit 1; }
    sleep 1
done
# The image initializes TCP client authentication separately from replication.
# This lab permits SCRAM replication from its private network only.
docker exec -u postgres "$primary" sh -ec 'printf "\nhost replication postgres all scram-sha-256\n" >> "$PGDATA/pg_hba.conf"'
sql "$leader" 'SELECT pg_reload_conf()' >/dev/null
sql "$leader" 'SHOW server_version'
sql "$leader" 'CREATE TABLE session_fixture(id integer PRIMARY KEY, revoked boolean NOT NULL); INSERT INTO session_fixture VALUES (1,false),(2,false);'
docker exec -u postgres -e PGPASSWORD "$standby" pg_basebackup \
    -d 'host=primary user=postgres application_name=identity_standby connect_timeout=3' \
    -D /tmp/identity-standby -R -X stream -c fast -w
# Provide the password through the process environment for the disposable WAL receiver.
docker exec -u postgres -e PGPASSWORD "$standby" pg_ctl -D /tmp/identity-standby \
    -l /tmp/identity-standby.log -t 30 -w start
test "$(sql "$replica" 'SELECT pg_is_in_recovery()')" = t
if refusal=$(sql "$replica target_session_attrs=read-write" 'SELECT 1' 2>&1); then
    echo 'Writer connection unexpectedly accepted a read-only standby' >&2
    exit 1
fi
printf '%s\n' "$refusal" | grep -F 'session is read-only'
test "$(sql "$writer" 'SELECT pg_is_in_recovery()')" = f

promote() {
    state=$(docker inspect --format '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}}' "$primary") || return 2
    if [ "$state" != 'exited no' ]; then
        echo 'Promotion refused while primary is running or not confirmed stopped'
        return 1
    fi
    docker exec -u postgres "$standby" pg_ctl -D /tmp/identity-standby -t 30 -w promote
}
status=0
promote || status=$?
test "$status" = 1
test "$(sql "$replica" 'SELECT pg_is_in_recovery()')" = t
sql "$leader" "ALTER SYSTEM SET synchronous_standby_names = 'FIRST 1 (identity_standby)'"
sql "$leader" 'SELECT pg_reload_conf()' >/dev/null
attempt=0
until [ "$(sql "$leader" "SELECT count(*) FROM pg_stat_replication WHERE application_name='identity_standby' AND state='streaming' AND sync_state='sync'")" = 1 ]; do
    attempt=$((attempt + 1))
    [ "$attempt" -lt 30 ] || { echo 'Synchronous replication readiness timeout' >&2; exit 1; }
    sleep 1
done
sql "$writer" 'BEGIN; SET LOCAL synchronous_commit=remote_apply; UPDATE session_fixture SET revoked=true WHERE id=1; COMMIT;'
test "$(sql "$replica" 'SELECT revoked FROM session_fixture WHERE id=1')" = t
if [ "$api_mode" = --api ]; then
    docker port "$primary" 5432/tcp | cut -d: -f2 > "$work/writer"
    # Ensure the real API's acknowledged writes are replayed before proceeding.
    sql "$leader" "ALTER SYSTEM SET synchronous_commit = 'remote_apply'"
    sql "$leader" 'SELECT pg_reload_conf()' >/dev/null
    .venv/bin/python scripts/staging_api_failover.py "$work" &
    api_pid=$!
    attempt=0
    until [ -f "$work/api-ready" ]; do
        kill -0 "$api_pid" 2>/dev/null || { wait "$api_pid"; exit 1; }
        attempt=$((attempt + 1))
        [ "$attempt" -lt 45 ] || { echo 'API fixture readiness timeout' >&2; exit 1; }
        sleep 1
    done
fi
docker stop -t 15 "$primary" >/dev/null
promote
test "$(sql "$writer" 'SELECT pg_is_in_recovery()')" = f
test "$(sql "$writer" 'SELECT id FROM session_fixture WHERE NOT revoked ORDER BY id')" = 2
sql "$writer" 'INSERT INTO session_fixture VALUES (3,false)'
test "$(sql "$replica" 'SELECT count(*) FROM session_fixture')" = 3
echo 'PASS: cross-container synchronous replication, guarded promotion, preserved revocation, and writer reconnection'
if [ "$api_mode" = --api ]; then
    docker port "$standby" 5432/tcp | cut -d: -f2 > "$work/writer.new"
    mv "$work/writer.new" "$work/writer"
    touch "$work/promoted"
    wait "$api_pid"
    api_pid=
fi
