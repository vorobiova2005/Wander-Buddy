# 🏗️ Architecture

## Components

```
 📱 Browser
    │  HTTPS  wander-buddy.zebaro.dev
    ▼
 🔀 server's reverse proxy  →  host port SERVER_PORT
    ▼
 🌐 wander-buddy-web  (Next.js 16, node web/server.js, port 3000, unprivileged user)
    ├─ / · /results · /quest/<town> · /progress · /account
    │                     → a page per screen (web/app/(screens)/): the server renders its title, description
    │                       and Open Graph tags; the app (the group's layout, client only) draws the screen
    ├─ /<anything else>   → 307 to /
    ├─ /_next/static/*    → hashed build files (cached for a year; missing → 404, as any path with a file extension)
    ├─ /VERSION           → the version as plain text (health check of this container)
    └─ /api/*             → rewrite (proxy) ─┐
                              ▼
                     ⚙️ wander-buddy-server  (Node 24 + Hono, port 8080, not published on the host)
                              ├─► 🗄️ wander-buddy-db  PostgreSQL 17: accounts, sessions, progress (not published)
                              ├─► 🚆 Transitous      reachability by regional transport   (step 03)
                              ├─► 🌤️ Open-Meteo      weather                              (step 04)
                              ├─► 📍 OpenTripMap     places of interest                   (step 04)
                              └─► 🤖 AI (Groq)       verdict as JSON                       (step 06)
```

- **Two containers, one entry point.** Next.js serves the site and passes `/api/*` on to the server by its compose
  service name (`rewrites` in `web/next.config.mjs`; `API_URL` is fixed at build time in the Dockerfile). The browser
  sees one origin, so the site itself needs no CORS. The proxy waits up to **90 s** (`experimental.proxyTimeout`): a
  verdict may take the towns' lookups plus the AI's 40 s budget ([ai-verdict.md](ai-verdict.md)). A restarted server
  container is reached again at once (checked: no 502).
- **Why no nginx (diploma, 24.11.2026).** The host already has a reverse proxy (TLS, the domain); Next.js serves its
  hashed files with `immutable` caching itself. A third container would add a hop and a config to deploy, nothing else.
  The deploy keeps its shape: the same two images and names; `docker-compose.yml` travels with every release.
- **Pages and the app.** Each screen is a Next.js page that only names itself on the server (`app/(screens)/metadata.ts`,
  texts from the same `uk.json` - `src/i18n/server.ts`, `src/lib/titles.ts`): a shared link shows "Квест: Bad Hersfeld"
  in a messenger and to a search engine. The screen itself is drawn in the browser by the app mounted in the screens' layout (a missing file's 404 has no app) -
  it is built from what only the browser has (progress in `localStorage`, the last search, the location, Leaflet).
  Moving between screens uses the History API, which Next.js follows natively, so the app stays mounted.
  On the server a quest's town is named by `GET /api/towns/:id` from the towns searches have already found (the
  locality cache: "hunfeld" → "Hünfeld", no Transitous request); an id no search made ("free-money-here") gets just
  "Квест"; the API not answering in 1.5 s - the name read from the id ("bad-hersfeld" → "Bad Hersfeld"), as before.
- **Installable app (PWA, diploma).** `app/manifest.ts` → `/manifest.webmanifest` (name, `standalone`, colours, icons
  192/512 and a maskable one - `public/icons/`, drawn from `favicon.svg` by `web/scripts/pwa-icons.mjs`); iPhone:
  `appleWebApp` + `apple-touch-icon`. `public/sw.js` - pages from the network, the last copy offline (any page carries
  the app; the last 30 kept); `/_next/static` and icons (hashed names) kept for good in one cache shared by every
  version, so a new version never drops the files its page has just loaded; `/api` always live and never stored -
  not even opened in a tab - except the "first 30 days" plan (last copy offline). Pages and the plan: one cache per
  version (`/sw.js?v=X.Y.Z`), older ones dropped. Not registered in development. Checked:
  Chrome's `Page.getInstallabilityErrors` - none; e2e `pwa.spec.ts` - manifest, icons, offline reload. A phone installs
  it only over HTTPS (the production domain), `localhost` counts as secure on the computer.
- **Development** has the same shape: Next.js serves the app on `:5173` and passes `/api` to the server on `:8080`.
- **Keys stay on the server.** The browser only talks to `/api`; every external call and every AI call is made
  by the server. Keys come from environment variables (`.env` locally, GitHub Actions secrets in production).
- **Swappable data sources.** Transport data comes through `TransitProvider` / `LocalityResolver`
  (`server/src/transit/`); switching the source is one new file and an env variable - [data-sources.md](data-sources.md).
- **Lasting cache.** Station → town answers and found places live in the `wander-buddy-state` volume (`/app/state`)
  and survive deploys (details: [data-sources.md](data-sources.md#caching)).
- **Accounts (diploma).** With a database (`DATABASE_URL`) a player can sign in - email + password or Google - and the
  progress is kept on the server ([accounts.md](accounts.md)); without one, progress lives in the browser's
  `localStorage` only, as in the coursework.

## One version

`VERSION` in the repository root is the only source:

| Who | How |
| --- | --- |
| web | `next.config.mjs` reads `../VERSION` at build time → `NEXT_PUBLIC_APP_VERSION`, shown on the screen and at `/VERSION` |
| server | `server/src/version.ts` reads `../../VERSION` at start → `GET /api/health` returns it |
| images | the server image copies the file (`/app/VERSION`); the web image has it built in |
| release | CD stops if the tag `vX.Y.Z` differs from `VERSION` |

## API contract

Defined in `server/src/app.ts`.

| Outcome | Status | Body |
| ------- | ------ | ---- |
| success | 200 | `{ "ok": true, ...payload }` |
| bad parameters | 400 | `{ "ok": false, "error": { "code": "bad_request", ... } }` |
| `lat`/`lon` outside the allowed countries | 400 | `{ "ok": false, "error": { "code": "origin_outside", ... } }` |
| `date` before yesterday or more than 60 days ahead (Europe/Berlin) | 400 | `{ "ok": false, "error": { "code": "date_out_of_range", ... } }` |
| origin not found | 404 | `{ "ok": false, "error": { "code": "origin_not_found", ... } }` |
| server-wide limit of new (uncached) searches reached | 429 | `{ "ok": false, "error": { "code": "busy", ... } }` - try again in a minute |
| data source down | 502 | `{ "ok": false, "error": { "code": "upstream_unavailable", ... } }` |
| unknown route | 404 | `{ "ok": false, "error": { "code": "not_found", "message": "..." } }` |
| unexpected failure | 500 | `{ "ok": false, "error": { "code": "internal", "message": "Internal server error" } }` |

`error.code` is machine-readable and stable; `error.message` is for logs, never shown to the user as is
(the web app maps codes to translated texts). The rules behind `origin_outside` and `busy` are in
[data-sources.md](data-sources.md).

**CORS** (`/api/*`): `https://wander-buddy.zebaro.dev` and `http://localhost:5173` by default,
`CORS_ORIGINS` (comma-separated) overrides. Other origins get no `Access-Control-Allow-Origin`.

## Delivery

The same CI/CD pattern as [Zebaro24/Zebaro-Core-Bot](https://github.com/Zebaro24/Zebaro-Core-Bot), deployed to the same server.

```
 git push main ─────────► CI  (.github/workflows/ci.yml)
                           gate:   npm ci → web: eslint, tsc, vitest → server: tsc, vitest → build
                           docker: build --target server, build --target web

 git push tag vX.Y.Z ───► CD  (.github/workflows/cd.yml), one release at a time
                           1. the CI workflow again (red → stop)
                           2. tag == VERSION file?            (no → stop)
                           3. docker build → ghcr.io/vorobiova2005/wander-buddy-{server,web}:{X.Y.Z, latest}
                           4. scp docker-compose.yml → server:/srv/wander-buddy/
                           5. ssh: docker login ghcr.io; docker compose -p wander-buddy up -d --pull always;
                              docker image prune -f
```

- The local check (`python scripts/gate.py` in the workspace) runs the **same npm scripts** as CI:
  `npm run lint | typecheck | test` in `web/` and `server/`.
- Secrets reach the remote script as environment variables (`envs:` of `appleboy/ssh-action`), never as
  text pasted into it.
- Both containers restart on their own (`restart: unless-stopped`) and have a `HEALTHCHECK`; the web
  container starts only after the server is healthy.
- **Clean stop.** The server container runs with `init: true` (a tiny init as PID 1 passes signals to Node). On
  `SIGTERM` (`docker stop`, a deploy) or `SIGINT` the server stops taking connections, finishes the open requests
  and exits - at the latest after 5 s, instead of being killed by Docker after 10 s.
- Secrets and variables the deploy needs are listed in the [README](../README.md#-cicd).

## Production

| What | Where |
| ---- | ----- |
| Site | https://wander-buddy.zebaro.dev |
| Health | `GET https://wander-buddy.zebaro.dev/api/health` → `{"ok":true,"version":"X.Y.Z"}` |
| Images | `ghcr.io/vorobiova2005/wander-buddy-server`, `ghcr.io/vorobiova2005/wander-buddy-web` |
| Server folder | `/srv/wander-buddy` (compose project `wander-buddy`) |
