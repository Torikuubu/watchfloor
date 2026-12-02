# Watchfloor: one image that serves the web page, the API and the background jobs (ADR-0008).
#   docker build -t watchfloor .
# Runs as the unprivileged "node" user on port 8080. Configuration comes only from environment
# variables (see apps/api/.env.example); nothing secret is baked into the image.
# Database migrations run as a separate step with the same image:
#   docker run --rm -e DATABASE_URL=... watchfloor ./node_modules/.bin/prisma migrate deploy

# ---- build: install, build the API-mode page, generate the database client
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
 && pnpm --filter @watchfloor/api exec prisma generate

# ---- runtime
FROM node:24.15.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production DEPLOYMENT=hosted API_HOST=0.0.0.0 API_PORT=8080 WEB_DIR=/app/web
WORKDIR /app
COPY --from=build --chown=node:node /src/node_modules ./node_modules
COPY --from=build --chown=node:node /src/package.json /src/pnpm-workspace.yaml /src/tsconfig.base.json ./
COPY --from=build --chown=node:node /src/packages/contracts ./packages/contracts
COPY --from=build --chown=node:node /src/apps/api ./apps/api
COPY --from=build --chown=node:node /src/apps/web/dist/api-mode ./web
USER node
WORKDIR /app/apps/api
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["./node_modules/.bin/tsx", "src/server.ts"]
