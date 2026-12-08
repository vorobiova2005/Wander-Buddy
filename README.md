# 🧭 Wander Buddy

> **Where can I go this weekend?** 🚆 A trip planner for exchange students that turns open transit data
> and AI into a ready-made day trip, played as a little quest. 🗺️✨

[![CI](https://github.com/vorobiova2005/Wander-Buddy/actions/workflows/ci.yml/badge.svg)](https://github.com/vorobiova2005/Wander-Buddy/actions/workflows/ci.yml)
[![CD](https://github.com/vorobiova2005/Wander-Buddy/actions/workflows/cd.yml/badge.svg)](https://github.com/vorobiova2005/Wander-Buddy/actions/workflows/cd.yml)
![Node](https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![Status](https://img.shields.io/badge/status-in%20development-orange)

🌐 **Live:** [wander-buddy.zebaro.dev](https://wander-buddy.zebaro.dev) · 🎨 **Design:** [Figma mockups](https://www.figma.com/design/eHJRa1GYGJOchFUhApeLTm/Wander-Buddy) ([`docs/ui.md`](docs/ui.md))

---

## 💡 The idea

You have just arrived in a new country for a semester abroad 🎒. You have a regional transport ticket,
a free Saturday, and no idea which of the towns around you are worth the trip.

**Wander Buddy** answers that in one screen:

1. 📍 **Pick a start** - your city (or your location), the day and how long you are ready to travel.
2. 🚉 **See what is reachable** - towns you can get to by regional trains and buses, with travel time and changes.
3. 🌤️ **Add the context** - the weather on that day and interesting places in each town.
4. 🧮 **Rank the options** - an own scoring formula weighs travel time, weather and things to see.
5. 🤖 **Get an AI verdict** - top 3 picks, a comparison, warnings and a plan for the day, as structured JSON.
6. 🗺️ **Look at the map** - destinations and routes on OpenStreetMap.
7. 🏆 **Play the quest** - a companion character, experience points, levels and visited towns.
   Progress stays in your browser, no account needed.

> 🇺🇦 The interface is in Ukrainian for now. English arrives in the next stage.

## 🚦 Project status

| Stage | What | State |
| ----- | ---- | ----- |
| 🧱 Skeleton | web + API containers, CI/CD, deploy | ✅ done |
| 🚆 Reachability | towns reachable by regional transport ([Transitous](https://transitous.org)), swappable source | ✅ done |
| 🌤️ Enrichment | weather ([Open-Meteo](https://open-meteo.com)) and places ([OpenTripMap](https://opentripmap.io)) at the town centre | ✅ done |
| 🧮 Scoring | own formula: trip, weather, places → 0-100 ([`docs/scoring.md`](docs/scoring.md)) | ✅ done |
| 🤖 AI verdict | top 3, plan for the day as a quest, checked JSON with a fallback ([`docs/ai-verdict.md`](docs/ai-verdict.md)) | ✅ done |
| 🗺️ UI | Figma mockups (phone + desktop) · web app: search, results on a map, quest with XP, progress; Вандер in 11 moods ([`docs/ui.md`](docs/ui.md)) | ✅ done |
| 👤 Accounts | email + password or Google, progress on every device; PostgreSQL ([`docs/accounts.md`](docs/accounts.md)) | ✅ done (Google: setup pending) |
| 🧳 The first 30 days | settling in Germany as a graph: topological order, deadlines from the law pulled back along dependencies ([`docs/settling.md`](docs/settling.md)) | ✅ done |
| 📏 Measurements | ~10 routes checked against bahn.de, response time with and without cache | 🔜 |

## 🛠️ Tech stack

| Part | Technology |
| ---- | ---------- |
| 🎨 Web app | [Next.js](https://nextjs.org) · [React](https://react.dev) · TypeScript · [Tailwind CSS](https://tailwindcss.com) · [react-i18next](https://react.i18next.com) · [Leaflet](https://leafletjs.com) + OpenStreetMap |
| ⚙️ API server | [Node.js](https://nodejs.org) 24 · [Hono](https://hono.dev) · TypeScript |
| 🗄️ Database | [PostgreSQL](https://www.postgresql.org) 17 (accounts, progress) · [PGlite](https://pglite.dev) in tests |
| 🌐 Web server | Next.js (standalone Node server) - the site + `/api` proxy |
| 🧪 Quality | ESLint · `tsc --strict` · [Vitest](https://vitest.dev) · Testing Library · [Playwright](https://playwright.dev) (phone + desktop) |
| 🐳 Delivery | Docker · GitHub Actions · GitHub Container Registry · `docker compose` over SSH |

## 🏗️ How it fits together

```
 📱 Browser ──► 🌐 wander-buddy-web (Next.js)
                   ├─ /          the built React app
                   └─ /api/*  ──► ⚙️ wander-buddy-server (Node + Hono)
                                     ├─► 🗄️ wander-buddy-db (PostgreSQL)
                                     └─► 🚆 Transitous · 🌤️ Open-Meteo · 📍 OpenTripMap · 🤖 AI
```

Three containers, one entry point: Next.js serves the site and proxies `/api` to the server, so the browser
sees a single origin. Neither the server nor the database is published on the host.
All calls to external services and to the AI go **through the server**, so API keys never reach the browser. 🔐

More: [`docs/architecture.md`](docs/architecture.md).

## 🏷️ One version

The [`VERSION`](VERSION) file is the only place the version lives:

- 🎨 the web app reads it at build time and shows it at the bottom of the screen;
- ⚙️ the server reads it at start and returns it from `/api/health`;
- 🚀 a release tag must match it (`v0.1.0` ↔ `0.1.0`), or the deploy stops.

## 📁 Project structure

```
.
├── 🎨 web/                  React app (Next.js)
│   ├── next.config.mjs      Next.js: standalone server, /api rewrite, version
│   ├── e2e/                 Playwright: search → results → quest → XP, on a phone and a desktop
│   └── src/
│       ├── App.tsx          the shell: navigation, routes, footer credits, level-up
│       ├── screens/         Search · Results · Quest · Progress
│       ├── components/      Вандер (11 moods), the map, city card, navigation, buttons, the error screen
│       ├── lib/             progress (XP, levels, badges), mood, quest without AI, routes, dates
│       ├── api/             the API client and its answer types
│       └── i18n/locales/    UI texts (uk.json)
├── ⚙️ server/               API server (Hono)
│   └── src/
│       ├── app.ts           routes, CORS and the JSON response format
│       ├── reachability.ts  stops → towns, caching (any data source)
│       ├── destinations.ts  towns + weather + places + score
│       ├── scoring.ts       the scoring formula (pure function)
│       ├── verdict.ts       candidates → AI → checked verdict or fallback
│       ├── ai/              the verdict schema, the AI interface + Groq
│       ├── enrichment/      weather and places sources: the interfaces + Open-Meteo, OpenTripMap
│       ├── transit/         data sources: the interfaces + Transitous
│       ├── version.ts       reads VERSION
│       └── index.ts         entry point
├── 📚 docs/                 technical pages
├── 🔄 .github/workflows/    ci.yml (checks) · cd.yml (deploy)
├── 🐳 Dockerfile            two targets: web and server
├── 🧩 docker-compose.yml    how the server runs both containers
├── 🏷️ VERSION               the one version of the app
└── 📄 LICENSE               MIT
```

## 🚀 Getting started

**You need:** Node.js 24+ and npm. Docker is optional.

```bash
git clone https://github.com/vorobiova2005/Wander-Buddy.git
cd Wander-Buddy
npm ci                  # 📦 installs web + server (npm workspaces)
cp .env.example .env    # 🔑 fill in the keys when a step needs them

npm run dev:server      # ⚙️ API on http://localhost:8080
npm run dev:web         # 🎨 app on http://localhost:5173 (proxies /api to :8080)
```

Open http://localhost:5173, pick a town and a day - the results, the map and the quest come from the API.

### 🧰 Useful commands

| Command | What it does |
| ------- | ------------ |
| `npm run check` | ✅ lint, types, unit tests for web and server |
| `npm run e2e -w web` | 🎭 end-to-end in the installed Chrome, phone and desktop (API answered from fixtures) |
| `npm run build` | 📦 production build of both parts |
| `docker compose up --build` | 🐳 both production containers locally → http://localhost:8080 |
| `npm run keys:check -w server` | 🔑 are the API keys in `.env` accepted? (prints verdicts and limits, never the keys) |

## 🔌 API

Every response is JSON with an `ok` flag:

```jsonc
// ✅ success
{ "ok": true, ... }
// ❌ failure
{ "ok": false, "error": { "code": "not_found", "message": "No route GET /api/x" } }
```

Error codes and their HTTP statuses: [`docs/architecture.md`](docs/architecture.md#api-contract).

| Method | Path | Answer |
| ------ | ---- | ------ |
| `GET` | `/api/health` | `{ "ok": true, "version": "0.1.0" }` - the server is alive 💚 |
| `GET` | `/api/stations?q=Fulda` | up to 5 matching stations 🚉 |
| `GET` | `/api/reachable?from=Fulda&date=2026-11-21&time=09:00&maxMinutes=120` | towns reachable by regional transport 🗺️ |
| `GET` | `/api/destinations?…` (same parameters) | the same towns + weather 🌤️ + places 🏰 + a score 🧮, best first |
| `GET` | `/api/verdict?…` (same parameters) | the AI verdict over the best 5: top 3, comparison, warnings, a quest, the character 🤖 |

`/api/reachable` takes `from=<place>` or `lat=…&lon=…` (inside the supported countries); `date`/`time` are
on the start's clock - Europe/Riga for Latvia, Europe/Berlin elsewhere, the answer's `zone` (default: today 09:00), `date` from yesterday to 60 days ahead; `maxMinutes` 15-180 (default 120);
`villages=true` also lists villages. Each town comes with minutes (waiting
included), transfers, arrival and the station. The `x-cache` header says `HIT` when the answer came from the cache.

```bash
curl "https://wander-buddy.zebaro.dev/api/reachable?from=Fulda&maxMinutes=120"
# { "ok": true, "provider": "transitous", "origin": {...}, "cities": [
#   { "id": "schluchtern", "name": "Schlüchtern", "kind": "town", "minutes": 42, "transfers": 0, ... }, ... ] }
```

🔁 Every data source is swappable (`TRANSIT_PROVIDER`, `WEATHER_PROVIDER`, `PLACES_PROVIDER`, …): see [`docs/data-sources.md`](docs/data-sources.md).

CORS allows `https://wander-buddy.zebaro.dev` and `http://localhost:5173` (override with `CORS_ORIGINS`).
`/api/destinations` adds to each town `weather` (WMO code, °C, rain %, mm, wind, sunshine hours - `null` beyond the
15-day forecast, see `enrichment.weather`) and `places` (name, category, rating 1-3, distance), both looked up at the
town centre, `sightsTotal` (notable sights around in all) and `score` - 0-100 with its parts (trip, weather, places),
by formula 3.1 in [`docs/scoring.md`](docs/scoring.md). Towns come best score first.

`/api/verdict` never fails because of the AI: without a key, when the model is down, too slow or too busy, or
answers wrongly twice, `verdict` is `null`, `ai.status` says why, and `fallback` is the ranking by score
([`docs/ai-verdict.md`](docs/ai-verdict.md#failures-and-limits)).

## 🔄 CI/CD

| When | Workflow | What happens |
| ---- | -------- | ------------ |
| push to `main` / pull request | **CI** | 🧪 install → lint → typecheck → tests → e2e → build · 🐳 both images build |
| tag `vX.Y.Z` | **CD** | 🧪 the same checks → 🏷️ tag == `VERSION`? → 🐳 build `wander-buddy-server` and `wander-buddy-web` → 📤 push to GHCR → 🚀 `docker compose up` on the server over SSH |

A tag on a red commit never reaches the server.

**Repository settings the deploy needs** (Settings → Environments → `prod`):

| Name | Kind | What |
| ---- | ---- | ---- |
| `SERVER_HOST` | secret | server address |
| `SERVER_USER` | secret | SSH user |
| `SSH_PRIVATE_KEY` | secret | SSH key for that user |
| `GROQ_API_KEY`, `OPENTRIPMAP_API_KEY` | secret | API keys (from the enrichment / AI steps) |
| `ADMIN_TOKEN` | secret | guards `/api/admin/*` (the AI stats); unset = no admin routes |
| `POSTGRES_PASSWORD` | secret | the database password (hex); read only when the database volume is first created |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secret | "Sign in with Google" ([`docs/accounts.md`](docs/accounts.md#google)); unset = email + password only |
| `PUBLIC_URL` | variable | the site's address (default `https://wander-buddy.zebaro.dev`): Google's redirect, allowed origin |
| `SERVER_PORT` | variable | host port of the web container |

## 🎓 About

Wander Buddy starts as a bachelor coursework in Computer Engineering: the **weekend quest** module of a
companion web platform for students in academic mobility programmes. The diploma project builds on the
same code (accounts, PWA, "First 30 days", travelling across Europe).

## 📄 License

[MIT](LICENSE) © 2026 Valentyna Vorobiova. Use it, learn from it, build on it - just keep the copyright notice. 🙌

Made with ☕ and 🚆 by [@vorobiova2005](https://github.com/vorobiova2005).
