FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/db/package.json packages/db/
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/extension/package.json apps/extension/
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

# API, worker and migrations share this image. Only the start command differs.
FROM deps AS server
RUN npm ci --omit=dev -w @job-agent/api -w @job-agent/worker -w @job-agent/db -w @job-agent/core
COPY packages packages
COPY apps/api apps/api
COPY apps/worker apps/worker
RUN npm run generate -w @job-agent/db && mkdir -p /data/uploads && chown -R node:node /data
ENV NODE_ENV=production STORAGE_DIR=/data/uploads API_HOST=0.0.0.0
USER node
CMD ["node", "--import", "tsx", "apps/api/src/server.ts"]

FROM deps AS web-build
RUN npm ci -w @job-agent/web
COPY apps/web apps/web
# The /api proxy target is fixed when the web app is built.
ARG API_URL=http://api:4000
ENV API_URL=$API_URL BUILD_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @job-agent/web

FROM node:24-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]
