# Two images from one file:
#   docker build --target web    → Next.js: the site + proxy of /api to the server container
#   docker build --target server → Node + Hono: the JSON API
# Both carry the same VERSION file (the one version of the app).

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json VERSION ./
COPY web/package.json web/
COPY server/package.json server/
RUN npm ci
COPY web web
COPY server server
# The web's /api rewrite points at the server container (service name in docker-compose.yml); fixed at build time.
ENV API_URL=http://wander-buddy-server:8080 \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Production dependencies of the server only (no Vite, React or test tools).
FROM node:24-alpine AS server-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY server/package.json server/
RUN npm ci --omit=dev -w server

FROM node:24-alpine AS server
ENV NODE_ENV=production \
    PORT=8080 \
    STATE_DIR=/app/state
WORKDIR /app/server
# Station → town answers survive restarts here (a named volume in docker-compose.yml).
RUN mkdir -p /app/state && chown node:node /app/state
# Same layout as the repository: server/dist/*.js reads ../../VERSION = /app/VERSION.
COPY --from=server-deps /app/node_modules /app/node_modules
COPY --from=build /app/VERSION /app/VERSION
COPY --from=build /app/server/package.json ./package.json
COPY --from=build /app/server/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:8080/api/health || exit 1
CMD ["node", "dist/index.js"]

FROM node:24-alpine AS web
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
# Next.js standalone: server.js with only the traced dependencies; the hashed static files and public/ beside it.
COPY --from=build --chown=node:node /app/web/.next/standalone ./
COPY --from=build --chown=node:node /app/web/.next/static ./web/.next/static
COPY --from=build --chown=node:node /app/web/public ./web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/VERSION || exit 1
CMD ["node", "web/server.js"]
