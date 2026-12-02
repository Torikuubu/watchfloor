# Watchfloor container images (ADR-0008).
#   docker build -t watchfloor .                                   the app: page, API and background jobs
#   docker build --target migrate -t watchfloor-migrate .          database migrations and operator scripts
# The app image holds the bundled server, the Prisma client and the built page only; it runs as the
# unprivileged "node" user on port 8080. Configuration comes only from environment variables (see
# apps/api/.env.example); nothing secret is baked into either image.
#   docker run --rm -e DATABASE_URL=... watchfloor-migrate                         applies migrations
#   docker run --rm -e DATABASE_URL=... watchfloor-migrate pnpm run db:verify      checks a (restored) database

# ---- build: install, build the API-mode page, generate the database client, bundle the server
FROM node:24.15.0-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
ENV CI=true
WORKDIR /src
# Dependencies first, so they are cached while only source files change
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN pnpm install --frozen-lockfile
COPY apps/api apps/api
COPY apps/web apps/web
COPY packages/contracts packages/contracts
COPY tsconfig.base.json ./
RUN pnpm --filter @watchfloor/web run build:api \
 && pnpm --filter @watchfloor/api exec prisma generate \
 && pnpm --filter @watchfloor/api run build
# The Prisma client (package and generated client with its query engine), laid out for the app image
RUN client="$(realpath apps/api/node_modules/@prisma/client)" \
 && mkdir -p /out/node_modules/@prisma \
 && cp -r "$client" /out/node_modules/@prisma/client \
 && cp -r "$client/../../.prisma" /out/node_modules/.prisma

# ---- migrate: the build stage as an unprivileged user, with the Prisma CLI and the migrations
FROM build AS migrate
USER node
WORKDIR /src/apps/api
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]

# ---- the app (default target)
FROM node:24.15.0-bookworm-slim AS runtime
# OpenSSL for the Prisma engine; npm, npx and corepack are not needed to run the app, so they go
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production DEPLOYMENT=hosted API_HOST=0.0.0.0 API_PORT=8080 WEB_DIR=/app/web
WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /src/apps/api/dist/server.mjs /src/apps/api/dist/server.mjs.map ./
COPY --from=build --chown=node:node /src/apps/web/dist/api-mode/index.html ./web/index.html
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "server.mjs"]
