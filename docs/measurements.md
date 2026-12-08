# 📏 Measurements

Two questions, real numbers only (sections 1-2: the coursework; 3-5: the diploma):

1. **Accuracy** - does Wander Buddy (on [Transitous](https://transitous.org) data) find the same journeys as Deutsche
   Bahn's own planner?
2. **Speed** - how long does an answer take, for a new search and for the same search again (cache)?

Measured on **17.11.2026** with `npm run measure -w server -- routes | timing` (`server/scripts/measure.ts`). Raw
numbers: [`measurements-data/`](measurements-data/) (`routes.json`, `timing.json`, `timing-empty-server.json`).

## 1. Accuracy: 10 control routes vs bahn.de

Origin **Fulda**, **Saturday 21.11.2026**, departure from **09:00**, regional transport only (what the
Deutschland-Ticket covers). bahn.de side: [`control-routes.md`](control-routes.md) - the first connection at or after
09:00 with the filter "Deutschland-Ticket connections only". Wander Buddy side: production
(`/api/reachable?from=Fulda&date=2026-11-21&time=09:00&maxMinutes=180`, 233 towns), the fastest station of each town.

**Pass threshold** (fixed before measuring): arrival within **±10 min** of bahn.de.

| # | Town | bahn.de arrival | Wander Buddy arrival | Δ min | Min. from 09:00 (bahn.de / WB) | Transfers (bahn.de / WB) | WB arrives at |
| -: | ---- | --------------- | -------------------- | ----: | ------------------------------ | ------------------------ | ------------- |
| 1 | Schlüchtern | 09:37 | 09:42 | +5 | 37 / 42 | 0 / 0 | Schlüchtern Bahnhof |
| 2 | Bad Hersfeld | 09:48 | 09:53 | +5 | 48 / 53 | 0 / 0 | Bad Hersfeld Bahnhof |
| 3 | Gelnhausen | 09:59 | 10:04 | +5 | 59 / 64 | 0 / 0 | Gelnhausen Bahnhof |
| 4 | Hanau | 10:13 | 10:18 | +5 | 73 / 78 | 0 / 0 | Hanau Hauptbahnhof |
| 5 | Eisenach | 10:40 | 10:32 | −8 | 100 / 92 | 1 / 1 | Hörschel Hp |
| 6 | Frankfurt am Main | 10:33 | 10:31 | −2 | 93 / 91 | 0 / 0 | Frankfurt (Main) Süd |
| 7 | Kassel | 10:51 | 10:52 | +1 | 111 / 112 | 0 / 0 | Kassel-Wilhelmshöhe |
| 8 | Gießen | 11:16 | 11:16 | 0 | 136 / 136 | 0 / 0 | Gießen Licher Straße |
| 9 | Würzburg | 12:00 | 11:56 | −4 | 180 / 176 | 1 / 1 | Würzburg-Zell |
| 10 | Marburg | 11:34 | 11:39 | +5 | 154 / 159 | 2 / 2 | Marburg Hauptbahnhof |

**Result:** all **10 / 10** towns found; **10 / 10** within ±10 min; mean |Δ| **4.0 min**, largest 8 min;
transfers equal on **10 / 10** (including the 2-transfer train + bus journey to Marburg).

What the differences are:

- **+5 min on the direct trains** (rows 1-4, 10): the same train and line as on bahn.de, but Transitous' one-to-all
  search gives an arrival exactly 5 minutes later. The constant offset suggests a fixed allowance added at the
  destination by the routing engine; the cause is **not verified** here. For a day trip it errs on the safe side
  (the user arrives earlier than shown, never later).
- **Earlier arrivals** (rows 5, 6, 8, 9) are not errors: Wander Buddy counts a town reached at its **first** station,
  bahn.de was asked for the main station. Eisenach is reached at Hörschel (a stop inside Eisenach, 8 min earlier),
  Frankfurt at Frankfurt Süd, Würzburg at Würzburg-Zell. Weather and places are looked up at the town centre, not at
  that station (step 04), so the plan for the day is not affected.
- "Minutes from 09:00" includes waiting for the first departure (a user leaving at 09:00 cares about that); bahn.de's
  "duration" in `control-routes.md` does not.

## 2. Speed: a new search vs the same search again

The web app asks `/api/destinations` (the towns with weather, places and score) and then `/api/verdict` (the AI);
`/api/destinations` computes the towns with the same code as `/api/reachable`. To see the parts, the measurement asks
`/api/reachable` first, so the `/api/destinations` row is the enrichment alone and the three rows add up to a whole
search. Search: Fulda, Sat 28.11.2026, up to 120 min.

- **New search** - a departure time nobody asked before: the answer is computed (Transitous, Open-Meteo,
  OpenTripMap, Groq). Station → town and places stay known from earlier searches, as for a real user.
- **Repeated** - the same search again: answered from the server's cache (`x-cache: HIT`).
- Time measured on the client: from sending the request to the whole JSON received.

### Production (https://wander-buddy.zebaro.dev, a measuring laptop in Germany)

| Endpoint | New search: mean | median | min - max | n | Repeated: mean | median | min - max | n |
| -------- | ---: | ---: | ---: | -: | ---: | ---: | ---: | -: |
| `/api/health` | - | - | - | - | 63 ms | 49 ms | 36 - 147 ms | 10 |
| `/api/stations?q=Fulda` | - | - | - | - | 74 ms | 70 ms | 66 - 92 ms | 10 |
| `/api/reachable` | 363 ms | 377 ms | 332 - 380 ms | 3 | 42 ms | 37 ms | 36 - 65 ms | 30 |
| `/api/destinations` | 726 ms | 1.1 s | 57 ms - 1.1 s | 3 | 48 ms | 47 ms | 42 - 67 ms | 30 |
| `/api/verdict` (AI) | 2.5 s | 2.5 s | 2.1 - 2.7 s | 3 | 42 ms | 39 ms | 34 - 63 ms | 30 |

A whole new search (towns → details → verdict, the sum of the **medians**) takes **about 4 s** (377 ms + 1.06 s +
2.53 s); the same search again about **0.12 s** (37 + 47 + 39 ms). Only three new searches were made, so no ratio
between the two is given. Every verdict was checked and accepted on the first try (`ai.status = ok`).

**Why one new `/api/destinations` took 57 ms** (the others 1 064 and 1 058 ms): the three new searches differ only in
the departure (07:43, 08:43, 09:43) and reach almost the same towns. The weather of a town on a day is kept in memory
for 1 h and the places on the volume for 30 days, so the first searches fetch them and the third finds all of its
towns already known - no call to Open-Meteo or OpenTripMap, only the score. Reproduced on a local server 03.12.2026
(Fulda, Sat 12.12.2026, the same three times): `/api/destinations` 364 → 110 → 7 ms. The mean over these three
(726 ms) mixes the two cases; the median is the honest middle.

### The worst case: an empty server (nothing known yet)

The same measurement on a local server started with an empty state folder (no station → town answers, no places):
every station has to be turned into a town and every town's places fetched.

| Endpoint | First search ever | The same search again (n = 3, mean) |
| -------- | ---: | ---: |
| `/api/reachable` | 8.5 s | 2 ms |
| `/api/destinations` | 13.6 s | 9 ms |
| `/api/verdict` (AI) | 2.9 s | 2 ms |

**About 25 s** for the very first search on an empty server (**one measurement**) - that is why the station → town answers and the places
are kept on the server's volume (30 days for places) and survive deploys: after the first searches of a region, a
new search is about 3-4 s.

## 3. AI answers the server rejects (diploma, D10)

The research question: what share of the AI's answers the server's check rejects, and why. `npm run ai-sample -w
server` against a local server (Groq `openai/gpt-oss-120b`, 02.12.2026): 20 verdicts (10 university towns in
Germany × the next two Saturdays, 09:00, up to 120 min), 12 week plans (arrival 12 days ago … in 5 days, EU / non-EU,
0-3 steps done), 10 trips across Europe (2-3 cities); about a quarter in English. Raw log lines and the summary:
`measurements-data/ai-sample-2026-12-02-*.json(l)`.

| Kind | Asked (logged) | AI answers | Rejected | Share | Accepted 1st / 2nd try | Our plan instead |
| ---- | -------------: | ---------: | -------: | ----: | ---------------------: | ---------------: |
| verdict, uk | 14 | 13 | 0 | 0 % | 13 / 0 | 1 (Groq 429) |
| verdict, en | 3 | 5 | 4 | 80 % | 1 / 0 | 2 |
| week plan, uk + en | 12 | 12 | 0 | 0 % | 12 / 0 | 0 |
| trip day plan (prompt v1), uk + en | 10 | 15 | 5 | 33 % | 5 / 5 | 0 |
| trip day plan (prompt v2), uk + en | 10 | 11 | 1 | 9 % | 9 / 1 | 0 |

- **Verdict, en:** both rejected verdicts are Gießen: the AI put a place's *name* into the id field
  (`otm:Marburger Kunstverein`) and did it again after being told - the check kept a made-up place off the screen.
- **Trip, prompt v1:** every rejection was the same rule - 3 places on the arrival day (a travel day, at most 2).
  **Prompt v2** names each day's own limit next to it ("travel day, at most 2 places") instead of only in the
  rules: first answers rejected went from 5 of 10 to 1 of 10. The one left wrote place *names* instead of ids.
- 3 more verdicts came while the AI was paused after a Groq 429 (8 000 tokens a minute; a verdict ≈ 3 400) - not
  in the log, nothing was asked. A sample needs ≥ 30 s between verdicts.
- Small samples: shares are for the direction, not for the decimals.

## 4. Speed of the diploma's parts (D10)

`BASE=http://localhost:8080 npm run measure -w server -- diploma` against a local server on the `diploma` branch
(production runs the coursework), 02.12.2026, the searches for Saturday 12.12.2026: each request new twice (another
time or date - nothing of it cached as a whole), then the same request five times. Raw numbers:
`measurements-data/timing-diploma-2026-12-02.json`.

| Request | New: mean | min - max | n | The same again: mean | min - max | n |
| ------- | ---: | ---: | -: | ---: | ---: | -: |
| `/api/reachable` from Wien (every train and coach) | 8.2 s | 1.1 - 15.3 s | 2 | 5 ms | 2 - 13 ms | 10 |
| `/api/verdict` Wien (with the towns' weather and places) | 19.5 s | 11.4 - 27.7 s | 2 | 5 ms | 3 - 9 ms | 10 |
| `/api/reachable` from Rīga | 856 ms | 762 - 949 ms | 2 | 6 ms | 3 - 13 ms | 10 |
| `/api/verdict` Rīga | 6.0 s | 3.3 - 8.7 s | 2 | 5 ms | 3 - 9 ms | 10 |
| `/api/trip/suggest` (a route by our rules) | 180 ms | 140 - 219 ms | 2 | 5 ms | 3 - 7 ms | 10 |
| `/api/trip` Fulda → Praha (2) → Wien (1) → Fulda | 3.1 s | 2.9 - 3.3 s | 2 | 6 ms | 4 - 8 ms | 10 |
| `/api/settling/week` Austria (AI) | 1.6 s | 1.5 - 1.6 s | 2 | 3 ms | 1 - 5 ms | 10 |
| `/api/settling/week` Latvia (AI) | 2.0 s | 1.9 - 2.2 s | 2 | 3 ms | 2 - 7 ms | 10 |

- **The first search of a new region is the slow one:** Wien's first search (15.3 s) turned its stations into towns
  for the first time; the second, a minute later from another hour, 1.1 s - the station towns were known by then. Rīga has few stations - under a second both times. The verdict here is
  asked without `/api/destinations` first, so its row includes the weather and the places of every town (the
  coursework's rows 2-3 together); Wien's places were all new.
- **Every repeated answer comes from the server's cache in under 15 ms** (`x-cache: HIT`), about 140 (Rīga's towns) to 3 900 times (Wien's verdict) faster.
- Every AI answer was accepted on the first try (`ai.status = ok`, `by = ai`).
- Two new requests per row: the free quotas (Groq: 8 000 tokens a minute) - a minute between new requests.
  The figures show the order of magnitude, not a distribution.

## 5. Control routes of the diploma (D10, to be taken 14.12.2026 - 28.02.2027)

The coursework's 10 routes again after the timetable change of 13.12.2026, plus what the diploma added: 5 legs of
"Travel Europe" (vs bahn.de, every train), 3 routes each from Wien (vs ÖBB Scotty), Rīga (vs Pasažieru vilciens) and
Bruxelles (vs SNCB). The list and the reference answers: `measurements-data/control-diploma.json` (`ref` is filled
in by hand from the planner: the first connection at or after the time). Then
`BASE=http://localhost:8080 npm run measure -w server -- control <date>` (a local `diploma` server) adds Wander Buddy's answer for the same day and prints the table
(`control-diploma-<date>.json`). Pass thresholds, fixed before measuring: arrival within **±10 min** for the weekend
search, within **±30 min** for a long-distance leg (another first train can be shown).

## Limits of these measurements

- One origin (Fulda) and one day of the week (Saturday); timetables change in mid-December - after that the control
  routes are to be taken again on bahn.de (`control-routes.md`).
- Few new searches (3 on production, 1 on the empty server): new searches cost the free quotas of the sources
  (Groq: 8 000 tokens a minute, one verdict ≈ 3 400 at the time, ≈ 4 000 since the cafés are given apart) and are spaced a minute apart; repeated searches cost nothing
  and are measured more often.
- Network time is included (client → server in Germany).
