FROM node:22-alpine AS dependencies

WORKDIR /app
COPY package.json package-lock.json ./
COPY web/package.json ./web/package.json
RUN npm ci --include=dev \
    && npm ls --workspace web typescript @types/node

FROM node:22-alpine AS builder

WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=dependencies /app/web/node_modules ./web/node_modules
COPY package.json package-lock.json ./
COPY web ./web
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace web

FROM node:22-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000
COPY package.json package-lock.json ./
COPY web/package.json ./web/package.json
RUN npm ci --omit=dev --workspace web && npm cache clean --force
COPY --from=builder /app/web ./web
RUN chown -R node:node /app
USER node

WORKDIR /app/web
EXPOSE 3000
CMD ["../node_modules/.bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]
