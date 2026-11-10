# Build from the repository root:  docker build -f backend/Dockerfile .
FROM rust:1.99.1-bookworm AS builder

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential libclang-dev libkrb5-dev libssl-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace
COPY backend/ .
RUN cargo build --release --locked -p identity-api

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends bash ca-certificates curl libgssapi-krb5-2 libssl3 socat xmlsec1 \
    && useradd --system --uid 10001 --create-home identity \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /workspace/target/release/identity-api /usr/local/bin/identity-api
COPY --chmod=755 scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint
USER identity

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/docker-entrypoint"]
