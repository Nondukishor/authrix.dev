# Build from the repository root:  docker build -f backend/Dockerfile .
FROM rust:1.99.1-bookworm AS builder

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential libclang-dev libkrb5-dev libssl-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace
COPY backend/ .
RUN cargo build --release --locked -p identity-api

# The code-action runner is a separate, small binary: the API never links the WebAssembly engine.
FROM rust:1.99.1-bookworm AS runner-builder
WORKDIR /workspace
COPY backend/ .
RUN cargo build --release --locked -p identity-action-runner

# Standalone runner image (used by scripts/action-runner-docker.sh in host regressions).
FROM debian:bookworm-slim AS action-runner
RUN useradd --system --uid 10002 --no-create-home action-runner
COPY --from=runner-builder /workspace/target/release/identity-action-runner /usr/local/bin/identity-action-runner
USER action-runner
ENTRYPOINT ["/usr/local/bin/identity-action-runner"]

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends bash ca-certificates curl libgssapi-krb5-2 libssl3 socat xmlsec1 \
    && useradd --system --uid 10001 --create-home identity \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /workspace/target/release/identity-api /usr/local/bin/identity-api
COPY --from=runner-builder /workspace/target/release/identity-action-runner /usr/local/bin/identity-action-runner
ENV ACTION_RUNNER_PATH=/usr/local/bin/identity-action-runner
COPY --chmod=755 scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint
USER identity

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/docker-entrypoint"]
