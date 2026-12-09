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
`hours` (optional, 2-10, default 6) - how long a day the traveller wants to walk around: a day holds
`placesPerDay(hours)` places - about 1.5 h a place with the way to the next (2 h → 1, 6 h → 4, 10 h → 7), half of it
on a travel day; the AI's plan and ours keep each day's own limit (`TripDayFrame.max`).
`interests` (optional, any of `architecture`, `museum`, `historic`, `nature`, `culture`; D14e) - each city's places
come in the traveller's order (`sightsByInterest`): the liked kinds first, inside each part the most famous first
(Wikipedia articles, `FAME_PROVIDER`), then rating and distance; 12 places to see and 3 cafés apart. The AI is told to
take them from the top; our plan takes them in that order; "+ Ще місце" adds the next one in it.

Answer: `legs` (from, to, date, `journeys`, `fares`, `fareAttempts`, `problem?` = `no_route` / `route_unavailable`),
`stops` (city, arrive, leave, nights, `stays`, `offers` - live prices, `links`, `places`), `plan` (`days[]` of `{date, city, places, tip}`,
`line`), `by` (`ai` / `rules`), `ai` (`status`, `problems`).

## Suggest a route

The owner's rule (02.12.2026): the traveller says how many days and, if they like, where (which countries, or how
many); nothing said - **2 days, 1 country**. The suggestion fills the form; every city and night stays editable, and
suggesting again starts from what the form has then. `server/src/suggest/index.ts` (pure rules, tests in
`suggest.test.ts`), `POST /api/trip/suggest` `{home, days, countries, countryCount, stops: [{city | null, nights}]}`.

| Rule | Value |
| --- | --- |
| cities to pick from | `suggest/cities.json`: 447 cities of ≥ 100 000 people in 33 countries (EU, CH, NO, GB, Western Balkans), from Wikidata (CC0) by `npm run build-cities -w server` |
| countries | the picked ones and those of the cities already in the form; then the nearest abroad (by the nearest big city to home) up to "how many" |
| how far | a city within `250 + 200 × nights` km of home (2 days - 450 km, 5 days - 1 050 km) |
| how many stops | the kept ones, one per country, about one per two nights; 4 at most, never more than nights |
| which city | the biggest of the country not within 40 km of home or of another stop (no Offenbach next to Frankfurt, no "Prague" next to a kept "Praha") |
| nights | the kept cities keep theirs; the rest shared out, the bigger cities first |
| order | always on to the nearest city not yet visited, from home |
| out of reach | a picked country with no city in reach is named (`tooFar`): "add days or pick another country" |

From Fulda: nothing said → Strasbourg, 1 night; 5 days in Italy → Milan 2 → Rome 2; 7 days, 3 countries →
Luxembourg 2 → Paris 2 → Amsterdam 2; 3 days in Spain → too far. A suggested city becomes the planner's city
(local name and id: "Prague" → "Praha") so it is the same as one picked by hand.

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

Journeys are looked for from 07:00 on the start city's clock (`TRAVEL_FROM`, `zoneOf` - Riga's for Riga, else Berlin's); each leg says its `zones` (from, to), and the screen shows a departure on the start's clock, an arrival on the end's, 4 of them, every mode.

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
leg (the cheapest in euro by default) times the travellers; the price per night of each city times its nights - the
offer the traveller picked or the price they typed, else the cheapest live offer (`offers`: Hostelworld, LiteAPI -
`data-sources.md`); and, if they want, an amount a day per traveller. Legs without any price and cities with neither
an offer nor a typed price are named under the total.

## In the app

Tab "Європа" (`/europe`, `web/src/screens/EuropeScreen.tsx`): the start and up to 4 cities picked by name (suggestions
after a pause in typing), nights, the first day, travellers, "back home" → Wander's line, a map of the cities, the
budget, then the days: each journey of the day (3 journeys, the cheapest ticket of each mode to choose, "Купити"),
on an arrival day the places to sleep - up to 5 live offers, cheapest first, with the price a night for the party
("ліжко в загальній кімнаті" / "окрема кімната"), "Обрати" puts one into the budget; without offers the 5 nearest from
OpenStreetMap - Booking and Airbnb with the dates and a field for the price per night, the
day's places ("На мапі ↗" each; "+ Ще місце" adds the best place of the city not on any day, "− Менше місць"
takes the last one off - `web/src/lib/days.ts`, kept in the browser; D14f-h: the places in the order of a walk with
the way to the next, "Мапа дня", "Прибрати / Замінити / Можна додати", and "Обід на маршруті" - see below) and the tip (ours when the AI's plan is not there). The form, the chosen fares and typed prices stay in
the browser (`wb.europe.v1`); e2e: `web/e2e/europe.spec.ts`.

## Lunch on the way (D14h)

`GET /api/food?lat=..&lon=..&kind=fast|cafe` → `{ ok, places }`: the 5 places to eat nearest to that point of the walk
(`server/src/food.ts`, source - `FoodProvider`, OpenTripMap kinds `fast_food` / `cafes`, `FOOD_PROVIDER=none` turns it
off). "Швидко й дешево" puts a big chain (McDonald's, Burger King, KFC, Subway, Nordsee, Bageterie…) first unless it is
more than 300 m farther than the nearest place. One answer per ~100 m (3 decimals) and kind is kept in memory up to a month
(an empty one - an hour); at most 60 new lookups a minute and 1 500 a day for the whole server (OpenTripMap's 5 000 a
day are shared with the places to see; one client of OpenTripMap for both). A busy or failed lookup shows no note -
the plan's lunch stays. Asked only when the traveller chooses a kind ("Обід на маршруті", one
choice for the quest and Travel Europe, `wb.lunch` in the browser): the quest - between the places around its lunch
step, the lunch step (of the food steps the one nearest to 13:00 - a morning coffee stays) becomes that place, with its
position kept in the step for the map after the first tick ("Не треба" - that step goes); a day of Travel Europe - by the middle of the
day's walk, "Обід: …" after the middle place and a dot on the day's map. Live 09.12.2026: Praha, Old Town - fast:
Bageterie Boulevard 144 m, KFC 213 m; café: Starbucks 21 m, Café Mozart 23 m; Fulda, Dom - fast: Nordsee 477 m,
Subway 573 m; café: Dom Cafe Wess 148 m.

## Caching and limits

| What | How long |
| --- | --- |
| whole trip | 30 min (2 min when our plan stood in for a failed AI, or a source failed) |
| journeys of a leg | 6 h |
| places to sleep of a city | 7 days |
| live prices of a city, per source, dates and travellers | 3 h (a failed source - not kept, the trip 2 min) |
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
