# One image for every role: web, worker or migrate (see docker/entrypoint.sh).
# Build: docker build -t backcast .
# Quick start (everything in one container): docker build --target quickstart -t backcast:quickstart .

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm --filter @backcast/web build \
 && pnpm --filter @backcast/worker build \
 && pnpm --filter @backcast/db build

# The app files every role needs, laid out under /app.
FROM node:22-bookworm-slim AS app
WORKDIR /app
# Web: Next's standalone server with its traced node_modules, plus static assets.
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
# Files the app serves as they are: the map outlines report maps draw on.
COPY --from=build /repo/apps/web/public ./apps/web/public
# Worker and migrator: single-file bundles.
COPY --from=build /repo/apps/worker/dist/index.mjs ./worker.mjs
COPY --from=build /repo/packages/db/dist/migrate.mjs ./migrate.mjs
COPY --from=build /repo/packages/db/dist/retention.mjs ./retention.mjs
COPY --from=build /repo/packages/db/dist/rewrap-keys.mjs ./rewrap-keys.mjs
COPY --from=build /repo/packages/db/dist/reset-password.mjs ./reset-password.mjs
COPY --from=build /repo/packages/db/migrations ./migrations

# Quick start: Postgres, the web app and the worker in one container with one volume, for trying
# Backcast out. Build with --target quickstart. For real use, run docker/compose.yml.
FROM postgres:16 AS quickstart
ARG BACKCAST_VERSION=dev
# The quick start runs on the machine of the person trying it, so AI base URLs may reach Ollama's
# and LM Studio's default ports there: in the container itself (or the host, with --network host)
# and on the Docker host. Compose allows none by default.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    BACKCAST_MIGRATIONS_DIR=/app/migrations BACKCAST_VERSION=${BACKCAST_VERSION} \
    BACKCAST_BASE_URL=http://localhost:3000 \
    BACKCAST_AI_EGRESS_ALLOW=localhost:11434,127.0.0.1:11434,[::1]:11434,localhost:1234,127.0.0.1:1234,[::1]:1234,host.docker.internal:11434,host.docker.internal:1234
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=app --chown=postgres:postgres /app /app
COPY --chmod=755 docker/quickstart.sh /usr/local/bin/backcast-quickstart
RUN mkdir -p /data && chown postgres:postgres /data
WORKDIR /app
USER postgres
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["backcast-quickstart"]

# The default image: one role per container (web, worker or migrate), as in docker/compose.yml.
FROM node:22-bookworm-slim AS runtime
# The release workflow passes the version; error reports carry it as their release.
ARG BACKCAST_VERSION=dev
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    BACKCAST_MIGRATIONS_DIR=/app/migrations BACKCAST_VERSION=${BACKCAST_VERSION}
WORKDIR /app
COPY --from=app --chown=node:node /app /app
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/backcast
USER node
EXPOSE 3000
# Health checks are set per role in docker/compose.yml (only web serves HTTP).
ENTRYPOINT ["backcast"]
CMD ["web"]
