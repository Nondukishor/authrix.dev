#!/bin/bash
set -u

identity-api &
app_pid=$!
socat TCP-LISTEN:8080,bind=0.0.0.0,reuseaddr,fork TCP:127.0.0.1:8081 &
proxy_pid=$!

shutdown() {
    trap - TERM INT
    kill -TERM "$app_pid" "$proxy_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
    wait "$proxy_pid" 2>/dev/null || true
}

trap 'shutdown; exit 0' TERM INT
wait -n "$app_pid" "$proxy_pid"
status=$?
shutdown
exit "$status"
