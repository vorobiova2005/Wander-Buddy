# 📝 Changelog

All notable changes. Versions follow [Semantic Versioning](https://semver.org); the version lives in [`VERSION`](VERSION).

## [Unreleased]

## [0.7.0] - 2026-12-18

### ✨ Added
- 🧑‍🚀 Вандер grows with the player: a gadget per level from 2 to 6 (compass, cap screen, rocket boots, scout drone,
  the Legend's cape), worn in every mood; four new badges (nature, five quests, three weekends in a row, the
  registration done) and a "new badge" note on the tick that brings one.
- 🌡️ The AI's verdict is checked against the forecast: a temperature in its texts outside the forecast is rejected
  and asked again.
- 📊 A research log of every verdict asked of the AI (tries, problems, outcome, flags) and
  `GET /api/admin/ai-stats` behind `ADMIN_TOKEN`; `npm run stats -w server` prints it, `npm run stats:prod -w server` - production's.
- 🏷️ Flag `unknown_name`: a German name in the verdict that is not in the data - logged, not rejected yet.
- 🔗 A page per screen (`/`, `/results`, `/quest/<town>`, `/progress`): the server puts the screen's title,
  description and link-preview tags into the HTML - a quest link shows "Квест: Bad Hersfeld · Wander Buddy".
  The quest's tab title gets the town's real name once loaded. Any other path → 307 to the search.
- 👤 Accounts on the server ([`docs/accounts.md`](docs/accounts.md)): email + password (scrypt) or Google (OpenID
  Connect + PKCE); a session cookie with no refresh tokens (30 days from the last use, ended at once on sign-out);
  without mail - a recovery code instead of a reset link; the progress stored per account by revision, so two devices
  never overwrite each other. PostgreSQL 17 as a third container (`wander-buddy-db`); without `DATABASE_URL` nothing changes.
- 🔐 The Акаунт screen (`/account`, from Прогрес): sign in, sign up, a new password by the recovery code (shown once),
  sign out (also everywhere), password, a new code, deleting the account. Signed in, the progress follows the player:
  a guest's quests move into the account, every tick is saved to it, two devices are merged quest by quest (the later
  change wins - an undo too); signing out clears this browser only once everything is saved.
- 🛏️ Live prices of places to sleep on Travel Europe: Hostelworld (hostels, 42 popular cities by their ids) and
  LiteAPI (hotels, an official API; on with `LITEAPI_KEY`) for the trip's nights and travellers - up to 5 offers a
  city with the price a night for the party ("ліжко в загальній кімнаті" / "окрема кімната"); the budget counts the
  cheapest until another is picked ("Обрати") or a price is typed. A city no source knows - as before. LiteAPI is
  asked at most 100 times a day (`LITEAPI_DAILY_LIMIT`), then hostels only.
- ⏱️ The weekend search asks "Скільки годин у місті" (2-10): the quest gets as many places to see (6 h - as before);
  "+ Ще місце / − Менше місць" on the quest until its first tick.
- 🚶 Travel Europe asks how many hours a day to walk around (2-10, 6 by default): each day gets as many places
  (about 1.5 h a place, half on a travel day); every day has "+ Ще місце" / "− Менше місць".
- 🗺️ "На мапі ↗" at every place and town of a quest and of Travel Europe's days: Google Maps at its coordinates.
- 🚆 The quest's way back opens the railway of the start's country: ÖBB Scotty from Austria with the trip filled in;
  SNCB from Belgium and Vivi from Latvia (they cannot be filled from a link - "впиши станції") with bahn.de along.
- 💶 Travel Europe's budget says the price per person too ("На 1 людину": the total split between the travellers).

### 🔧 Changed
- ⚡ The web app is served by **Next.js 16** (a standalone Node server) instead of Vite + nginx: the same screens and
  URLs; `/api` is passed on to the server by Next.js (90 s, as before); a missing file is still a real 404; the web
  container listens on 3000 as an unprivileged user.
- 🗺️ The Map tab appears only after the first search, with a short pop - before it, it led back to the search and
  looked broken.

- 🧳 **Перші 30 днів** (`/start`, the tab "30 днів"): 13 settling-in steps for Germany (registration, insurance,
  enrollment, bank, Rundfunkbeitrag, the residence permit for non-EU students, the Erasmus+ learning agreement …)
  as a graph - ordered by dependencies and urgency (Kahn's topological sort), each due by the law, the programme or
  our advice, with sources; a deadline is pulled earlier when a step that needs it is due sooner. `GET /api/settling/plan`.
  Ticks and the profile are kept with the progress (and in the account).
- 🗓️ "План на тиждень": the AI lays the open steps over the next 7 days with tips; the server checks the plan against
  the graph (needs first, deadlines, nothing due left out, ≤ 3 a day, Ukrainian) and asks once more, else plans by
  the rules. `GET /api/settling/week`; logged as `kind: "week"` in the AI research log (`npm run stats -w server -- 7 week`).

- 🇬🇧 **English:** the whole interface in English too - "Українська / English" in the footer, kept in the browser;
  dates and numbers follow the language. A test keeps both languages complete. The AI (the verdict, the quest,
  the week plan) writes in the app's language (`lang=en`), and the server checks it did.
- 📲 **Installable app (PWA):** a manifest, icons (also maskable and for iPhone), a theme colour, and a service worker -
  once visited, the app opens without a network (the progress, the first 30 days); live trips need the network.

### 🐛 Fixed
- 🚉 A station picked from the suggestions as is ("Kassel Hbf") is found: the station search answers it as
  "Kassel Hauptbahnhof", which the name check used to drop - "Не знайшов такої станції".
- 🧭 "Підказати маршрут" on Travel Europe: the days and countries fields sit under the title again - they were
  pushed out of the card to the right (on a phone - past the screen's edge).
- 👆 Everything clickable shows the hand cursor (Tailwind 4 leaves buttons with the arrow); a disabled control
  shows "not allowed".
- 👁️ Every password field has a "show / hide" button - a typo at sign-up no longer locks the user out.
- 🕐 Times are on the clock of the start, not always Berlin's: "09:00" typed in Riga is 09:00 in Riga (it was read
  as 10:00 Riga time), arrivals and the quest are shown on Riga's clock, the AI reads them so; the weather is each
  town's own day. Travel Europe: a departure on the start city's clock, an arrival on the end city's. The answer
  says its `zone`; the form's hint is "за місцевим часом там, звідки їдеш".

### 🐛 Fixed (after the coursework review)
- ☕ Cafés reach the AI: they are given apart from the sights, so a town with eight sights no longer loses them and
  the lunch break of the quest can be at a real café.
- 🤖 The AI is told to name only the places it was given - no restaurant from its own memory.

### 🔒 Limits (after the coursework review)
- One new AI verdict a minute for the whole server (was 20 calls): one verdict is about 4 000 tokens, the free Groq
  plan has 8 000 a minute.
- At most 500 new searches in 24 hours (Transitous asks to coordinate above ~720 heavy requests a day).

## [0.6.1] - 2026-11-18

### 🐛 Fixed
- ♿ The "за часом Німеччини" hint sat inside the label of the departure field, so the field was read as "Виїзд о за
  часом Німеччини". It is now the field's description. A test runs the search form in three time zones (0.6.0 did not
  reach production: CI, running in UTC, caught it).

## [0.6.0] - 2026-11-18

After a review of the whole code: nothing a user does - or a broken link, a full storage, a slow AI - ends in a blank
page or a wrong result any more.

### ✨ Added
- 🛟 An error screen instead of a blank page, with "Оновити сторінку" and "Почати прогрес заново".
- 💾 A note on the quest and progress screens when the browser keeps nothing (private mode, storage blocked or full).
- 🕘 "за часом Німеччини" next to the departure time when the device is in another time zone.
- 🗂️ Each screen names the browser tab.

### 🔧 Changed
- 🔎 "Новий пошук" brings back the same search - town or "Я тут", day, time, limit - also after a shared link or a reload.
- 📍 "Я тут": a town typed meanwhile wins over a late position; denied, too slow and no position each get their own advice.
- 🗺️ Map: overlapping labels are hidden until there is room; town 1 always lies on top of town 3.
- 🧭 The AI writes place names as on the map ("Kloster Schlüchtern"), in Ukrainian words; an answer with ё, ы, э, ъ is asked again.
- 🏅 "Під дощем" and "Рання пташка" are decided by the first ticked step - a newer forecast can no longer take them away.

### 🐛 Fixed
- A progress edited by hand or cut off no longer breaks the app: broken records are dropped, ticks on missing steps ignored.
- A cut-off quest link ("%E0") opens the search instead of crashing.
- Two towns with the same name (two "Neuhof") are two towns with stable ids; the origin's namesake far away is kept.
- After a late train the quest may run past midnight; a quest before the arrival is refused.
- The AI's verdict no longer stays 6 h on a list of towns with gaps.
- Only Enter or Space opens a town from a focused map pin.

### 🔒 Security and limits
- Coordinates outside Germany, empty coordinates and days long gone are refused (`origin_outside`, `date_out_of_range`).
- At most 30 new searches and 20 AI calls a minute for the whole server (`busy`, 429); 40 s for the AI; station
  suggestions cached for a day.
- A clean stop on deploy (`init`, SIGTERM); the proxy waits 90 s for the verdict.

## [0.5.1] - 2026-11-17

### 🔧 Changed
- 🔗 Clean URLs instead of `#/` ones: `/results?from=…`, `/quest/<town>?…`, `/progress`. Old `#/` links still open
  and move to the clean URL. An end-to-end test checks deep links, reload, the old links and the back button.

## [0.5.0] - 2026-11-17

### ✨ Added
- 🗺️ **The web app** (step 07), built from the Figma mockups, for phones and desktops (≥ 1024 px: top bar, two
  columns):
  - 🔎 **Пошук** - where from (station suggestions, or "Я тут" by location), this weekend or another date,
    departure time, travel limit;
  - 📍 **Результати** - the map (Leaflet + OpenStreetMap) with the start, the top 3 and two more towns, a legend;
    Вандер's verdict, reasons, comparison, warnings; the other towns on demand; pointing at a card lights its pin;
  - 🧭 **Квест** - the AI's plan, or for any other town a plan from its places; tap a step to complete it (again to
    undo), "+XP" pops up; the way back on bahn.de;
  - 🏆 **Прогрес** - level and title, XP, visited towns on a map, 6 badges with hints; a level-up moment.
- 🧑‍🚀 Вандер in 11 moods with his own funny lines; the app picks a situational mood (sleepy, rainy, cold, hungry,
  lost, waiting, celebrating) from the data, the AI's mood otherwise.
- 💾 Progress only in the browser (localStorage); a started quest keeps its own plan.
- 🔗 The search lives in the URL: back works, reload keeps the screen, a link can be shared.
- 🎭 End-to-end test (Playwright, the installed Chrome): search → results → quest → XP, on a phone (also at
  360 px) and a desktop; in the gate and in CI.
- ♿ Accessibility: whole cards and steps are read, one status line for loading, AA contrast for small text,
  44 px touch targets, keyboard-friendly station list.
- 🔤 Fonts Unbounded + Manrope served by the app itself (no Google request); the map loads in its own chunk.
- 🖥️ Desktop layout checked from 1024 × 768 to 1920 × 1080: the results map with its legend always fits the screen
  height and stays in view; on the quest screen the town, Вандер and the buttons stay in view, the steps and their map
  scroll; map labels flip to the side with room, never cut by the map's edge.

### 🔧 Changed
- 🤖 The AI verdict keeps ids out of its texts (names only) and writes the quest as a plan for the day; a text
  with an id is sent back to the model.

## [0.4.1] - 2026-11-17

### 📚 Docs
- 🎨 UI mockups in Figma linked from the README; `docs/ui.md` - design tokens (colors, spacing, radii, fonts
  Unbounded + Manrope), components, the four screens, and Вандер the companion with 11 moods (4 chosen by the AI,
  7 by the app from the trip data - sleepy, rainy, cold, hungry, lost, waiting, celebrating).

## [0.4.0] - 2026-11-17

### ✨ Added
- 🧮 **Scoring formula** (3.1): S = 100 · (0.4 · trip + 0.3 · weather + 0.3 · places), each part 0-1;
  `/api/destinations` now gives every town a `score` with its parts and sorts the towns best first.
  Unknown weather or places count as average and are flagged. Specification and a worked example:
  `docs/scoring.md`.
- 🏰 `sightsTotal` - how many notable sights a town has around its centre in all (Frankfurt 265, Kassel 100,
  Sontra 1) - the scoring needs it to tell a small town from a city.
- 🤖 `GET /api/verdict` - the AI verdict over the best 5 towns: top 3 with reasons, a comparison, warnings, a plan for
  the day as a quest with xp, and a line of the companion character. Checked before it is shown (JSON, schema, every
  id from the data, quest times in order and after the arrival); otherwise the ranking by score - never an error.
  Prompt, schema and a real example: `docs/ai-verdict.md`.
- 🔁 The AI source is swappable too: `AI_PROVIDER`, `GROQ_MODEL` (default `openai/gpt-oss-120b`).
- 🛡️ Groq quota protection: verdicts cached 6 h, identical requests share one call, a 60-second pause after a
  failure, little reasoning (`reasoning_effort: low`, ≈ 3 400 tokens per verdict, ~6 s).

## [0.3.0] - 2026-11-17

### ✨ Added
- 🌤️🏰 `GET /api/destinations` - the reachable towns with the **weather on the trip day** (Open-Meteo: WMO code,
  min/max °C, rain chance and mm, wind, sunshine hours; `out_of_range` beyond 15 days) and **places to see**
  (OpenTripMap: sights rated 2+ and cafés, with category and rating), both looked up at the **town centre**.
- 🔁 Weather and places sources are swappable like transport: `WeatherProvider` / `PlacesProvider`,
  `WEATHER_PROVIDER` / `PLACES_PROVIDER` (`none` turns places off).
- 💾 Found places are kept 30 days on the server's volume, so deploys do not spend the daily quota again.
- 🛡️ Quota protection: places only for towns (not villages), at most 40 towns per search, requests spaced to
  5 per second with retries, and a 10-minute pause for a source that keeps failing.
- 🙏 Footer credits Open-Meteo and OpenTripMap.

### 🔧 Changed
- Each town now has a `center` (its place in OpenStreetMap): a suburban fastest station no longer means suburban
  sights (Eisenach: old town instead of Hörschel).

## [0.2.0] - 2026-11-17

### ✨ Added
- 🚆 `GET /api/reachable` - towns reachable by regional transport (what the Deutschland-Ticket covers) from a
  station or a point, for a date, time and travel limit (15-180 min). Each town: minutes with waiting included,
  transfers, arrival, the fastest station. Villages hidden unless `villages=true`.
- 🚉 `GET /api/stations?q=` - station search for the origin (Germany, real name matches only).
- 🔁 Swappable data sources: `TransitProvider` / `LocalityResolver` interfaces; Transitous is the first
  implementation; another API or library = one file + `TRANSIT_PROVIDER`.
- ⚡ Caching: whole answers for 6 h (`x-cache: HIT/MISS`), station → town for good on a Docker volume;
  identical concurrent searches share one request to the source.
- 🔑 `npm run keys:check -w server` - are the API keys accepted (prints verdicts, never keys).
- 🧪 Control routes from Fulda checked on bahn.de (`docs/control-routes.md`).
- 🙏 Footer credits Transitous and OpenStreetMap, as their licences require.

## [0.1.0] - 2026-11-17

### ✨ Added
- 🎨 Web app skeleton: one screen in Ukrainian, a live indicator that the server answers, the app version at the bottom.
- ⚙️ API server: `GET /api/health` → `{ "ok": true, "version": "0.1.0" }`, one JSON error format, CORS for the site.
- 🐳 Two containers: `wander-buddy-web` (nginx: site + `/api` proxy) and `wander-buddy-server` (API).
- 🔄 CI on every push to `main`; CD on a `vX.Y.Z` tag → images in GHCR → deploy to the server.
- 🏷️ One version for web and server from the `VERSION` file.
- 📄 MIT license.
