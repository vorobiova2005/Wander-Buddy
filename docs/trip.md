# 🧭 Travel Europe

A trip of a few cities, chosen by the traveller with the nights in each: journeys and ticket prices of every leg,
places to sleep (with booking links) and to see in every city, and a plan day by day - the AI's, checked by ids,
or ours. Code: `server/src/trip.ts` (rules - pure functions; tests in `trip.test.ts`); sources - `data-sources.md`
(Trip routes and places to sleep, Ticket prices).

## API

| Route | What |
| --- | --- |
| `GET /api/cities?q=Praha` | cities and towns anywhere (`JourneyPlanner.findCities`): `{id, name, country, lat, lon, region?}`; cached 24 h |
| `POST /api/trip?lang=uk\|en` | the whole trip; body below. `400 bad_request` - a broken body, `400 bad_trip` - out of the limits, `429 busy` |

```json
{ "home": <city>, "stops": [{ "city": <city>, "nights": 2 }, { "city": <city>, "nights": 1 }],
  "start": "2026-12-12", "returnHome": true, "guests": 1 }
```

Limits (`TRIP_LIMITS`): 1-4 cities, 1-7 nights each, 14 nights in all, a start from today to 180 days ahead,
1-6 travellers, never the same city twice in a row (with `returnHome`, the last city is not home either).

Answer: `legs` (from, to, date, `journeys`, `fares`, `fareAttempts`, `problem?` = `no_route` / `route_unavailable`),
`stops` (city, arrive, leave, nights, `stays`, `links`, `places`), `plan` (`days[]` of `{date, city, places, tip}`,
`line`), `by` (`ai` / `rules`), `ai` (`status`, `problems`).

## The days

`home → city 1` on the start day; each next journey on the day the nights of the city before end; with `returnHome`
one more journey home from the last city. A day belongs to the city the traveller sleeps in; the last day - the
leaving day - to the last city. Arrival and leaving days are **travel days**.

Fulda → Praha (2 nights) → Wien (1) → Fulda from 12.12.2026:

| Day | City | Travel day | Places at most |
| --- | --- | --- | --- |
| 12.12 | Praha | yes (Fulda → Praha) | 2 |
| 13.12 | Praha | no | 4 |
| 14.12 | Wien | yes (Praha → Wien) | 2 |
| 15.12 | Wien | yes (Wien → Fulda) | 2 |

Journeys are looked for from 07:00 Berlin time of the travel day (`TRAVEL_FROM`), 4 of them, every mode.

## The day plan and its check

The AI gets the fixed days (date, city id, travel day) and each city's best 12 places (OpenTripMap, 3 km, with ids,
category, rating, distance) and answers JSON `{days: [{date, city, places: [ids], tip}], line}`. Before anyone sees
it (`checkPlan`; the same rules for our plan):

| Rule | Problem text (reason in the AI log) |
| --- | --- |
| exactly the trip's days, in order | `exactly N days`, `days of the trip in order` (`bad_day`) |
| the day's city is the one the traveller is in | `is in city "…", not "…"` (`wrong_city`) |
| a place of that day's city | `is not a place of city` (`foreign_place`) |
| no place twice | `is in the plan twice` (`duplicate_place`) |
| at most 4 places a day, 2 on a travel day | `at most N places` (`too_many_places`) |
| no id in a tip or the line | `an id in the text` (`id_in_text`) |
| texts in the app's language | `not Ukrainian` / `not English` |

A rejected answer is sent back once with its problems; still wrong, the AI down or no key → our plan
(`rulesPlan`): each city's places by rating, dealt round by round over its days, so the best spread out instead
of filling the first day; no texts (the app shows its own). Every AI plan goes to the AI log as `kind: "trip"`
(`GET /api/admin/ai-stats?kind=trip`) - with the countries of the chosen cities ("CZ → AT"), never the home.

## Budget

Not on the server: `web/src/lib/budget.ts` (pure functions, tests in `budget.test.ts`) adds the chosen fare of each
leg (the cheapest in euro by default) times the travellers, the price per night the traveller types in after looking
at Booking or Airbnb times the nights - OpenStreetMap has no prices (`data-sources.md`) - and, if they want, an amount
a day per traveller. Legs without any price and cities without a typed price are named under the total.

## In the app

Tab "Європа" (`/europe`, `web/src/screens/EuropeScreen.tsx`): the start and up to 4 cities picked by name (suggestions
after a pause in typing), nights, the first day, travellers, "back home" → Wander's line, a map of the cities, the
budget, then the days: each journey of the day (3 journeys, the cheapest ticket of each mode to choose, "Купити"),
on an arrival day the places to sleep (5 nearest, Booking and Airbnb with the dates, the price per night), the
day's places and the tip (ours when the AI's plan is not there). The form, the chosen fares and typed prices stay in
the browser (`wb.europe.v1`); e2e: `web/e2e/europe.spec.ts`.

## Caching and limits

| What | How long |
| --- | --- |
| whole trip | 30 min (2 min when our plan stood in for a failed AI, or a source failed) |
| journeys of a leg | 6 h |
| places to sleep of a city | 7 days |
| places to see of a city | 24 h |
| ticket prices | 30 min (in `prices/`) |

Keys hold the city's id **and** its position (0.01°): a city comes from the client, so one sent with another city's
id never fills that city's entries. At most 10 new trips and 10 AI calls a minute for the whole server; the same trip asked twice at once is computed
once. Failing sources do not fail the trip: a leg without journeys says why, a city without places gets none.

## Measured live - 02.12.2026, locally

`npm run trip -w server -- 2026-12-12 Fulda Praha:2 Wien:1`:

| Leg | Journeys | Fastest of the morning | Cheapest |
| --- | --- | --- | --- |
| Fulda → Praha, 12.12 | 4 | 6 h 27 min, 3 transfers (ICE + IC + FlixBus) | coach 35.87 € (FlixBus) |
| Praha → Wien, 14.12 | 4 | 4 h 22 min, 2 transfers | train 12.90 € (RegioJet), coach 15.88 €, plane 139 € |
| Wien → Fulda, 15.12 | 4 | 7 h 14 min, 2 transfers (ICE) | coach 48.37 € (FlixBus) |

Praha - 19 places to sleep, 11 to see; Wien - 20 and 11. The AI's plan (Groq, `openai/gpt-oss-120b`) passed the
check on the second answer. 4.9 s cold, 0 ms from memory. German long-distance trains have no price yet (no open
DB search) - the coach is the cheapest known.
