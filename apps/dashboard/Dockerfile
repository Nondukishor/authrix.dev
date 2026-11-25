# Build from the repository root:  docker build -f apps/dashboard/Dockerfile .
FROM node:22-alpine AS base
ENV NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS="--dns-result-order=ipv4first"
RUN corepack enable

# Keep only the files this app needs so dependency layers cache well.
FROM base AS pruner
WORKDIR /repo
COPY . .
RUN corepack pnpm dlx turbo@2.11.10 prune @identity/dashboard --docker

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store --network-concurrency=8 --fetch-retries=5 --fetch-retry-mintimeout=2000 --fetch-retry-maxtimeout=60000
COPY --from=pruner /repo/out/full/ .
ARG NEXT_PUBLIC_LANDING_URL
ARG NEXT_PUBLIC_DASHBOARD_URL
ENV NEXT_PUBLIC_LANDING_URL=$NEXT_PUBLIC_LANDING_URL \
    NEXT_PUBLIC_DASHBOARD_URL=$NEXT_PUBLIC_DASHBOARD_URL
RUN pnpm turbo run build --filter=@identity/dashboard

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
COPY --from=builder --chown=node:node /repo/apps/dashboard/.next/standalone ./
COPY --from=builder --chown=node:node /repo/apps/dashboard/.next/static ./apps/dashboard/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/dashboard/server.js"]
