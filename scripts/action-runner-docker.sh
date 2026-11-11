#!/bin/sh
# Test harness for host (macOS) regressions only. The identity API spawns this path as its
# ACTION_RUNNER_PATH; it runs the Linux action runner (which refuses to run on other systems) in a
# throwaway container with no network, a read-only root, no capabilities and few processes.
# Build the image first: docker build -f backend/Dockerfile --target action-runner -t identity-action-runner:dev .
exec docker run --rm -i --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --pids-limit 8 --memory 256m --cpus 1 \
  identity-action-runner:dev "$@"
