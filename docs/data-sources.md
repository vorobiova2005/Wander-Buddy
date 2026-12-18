# 🚆 Data sources

Where the server gets its data, what it may do with it, and how to swap a source.

## Swappable by design

The server talks to every external source only through an interface:

| Interface | File | Answers | Used for | Now |
| --------- | ---- | ------- | -------- | --- |
| `TransitProvider` | `transit/types.ts` | `findStations(text)`, `reachableStops({origin, departure, maxMinutes})` | origin search, "where can I get to" | Transitous |
| `LocalityResolver` | `transit/types.ts` | `localityAt({lat, lon})` → `{ name, kind, center }` | grouping stations into towns, the town centre | Transitous |
| `WeatherProvider` | `enrichment/types.ts` | `daily(points, date)` → forecasts | weather on the trip day | Open-Meteo |
| `PlacesProvider` | `enrichment/types.ts` | `near(point, radius)` → places | what to see | OpenTripMap |
| `FoodProvider` | `enrichment/types.ts` | `food(point, radius, kind)` → places to eat (fast food / cafés) | lunch on the way (D14h, `/api/food`) | OpenTripMap |
| `FameProvider` | `enrichment/types.ts` | `famous(point, radius)` → listed monuments with Wikipedia article counts (two queries at a time, 8 s at most; `FamousFirst` waits for it 3 s after the places - late: the places as they are, `partial`, the answer kept for the next ask) | famous places first (`fame`) | Wikidata Query Service |
| `JourneyPlanner` | `transit/types.ts` | `findCities(text)`, `journeys({from, to, departure, count})` | cities and routes of a trip ("Travel Europe") | Transitous |
| `StayProvider` | `stays/types.ts` | `near({center, radiusKm, limit})` → places to sleep | where to sleep on a trip | Photon (OpenStreetMap) |
| `FareProvider` | `prices/types.ts` | `covers(query)`, `fares({from, to, date})` → priced connections | ticket prices of a trip ("Travel Europe") | Kiwi, FlixBus, RegioJet, Trenitalia |

Everything else (`reachability.ts`, `destinations.ts`, the API) knows no source by name. Each kind has a
registry (`transit/index.ts`, `enrichment/index.ts`) and a variable: `TRANSIT_PROVIDER`, `LOCALITY_RESOLVER`,
`WEATHER_PROVIDER`, `PLACES_PROVIDER` (`none` turns places off), `FAME_PROVIDER` (`none` keeps the places source's order), `FOOD_PROVIDER` (`none` - no lunch choice).

**To switch to another API or library** (an unofficial DB client, a self-hosted MOTIS, ...):

1. Write `server/src/transit/<name>.ts` implementing one or both interfaces - map the source's data to
   `Station` / `ReachableStop` (minutes from the departure time with waiting included, vehicles used,
   `rail: true` for railway stations).
2. Add one line to the registry in `server/src/transit/index.ts`.
3. Set `TRANSIT_PROVIDER=<name>` and/or `LOCALITY_RESOLVER=<name>` (`.env`, docker-compose, CD).

The tests in `reachability.test.ts` already run the service on a fake provider - a new source only needs its own
mapping tests (like `transit/transitous.test.ts`).

## Ticket prices (diploma, "Travel Europe")

`prices/index.ts` keeps **one list of sources per mode**, asked in order: the next source is asked only when the
ones before it found nothing for that mode, failed, or do not cover the route (`covers` - no network). The modes
are asked side by side. A source in two lists (RegioJet: trains and coaches) is asked once per journey.

| Mode | Default list | Variable |
| ---- | ------------ | -------- |
| flight | `kiwi` | `FARES_FLIGHT` |
| train | `trenitalia,regiojet,flixbus` | `FARES_TRAIN` |
| bus | `flixbus,regiojet` | `FARES_BUS` |

**To add or swap a source:** write `server/src/prices/<name>.ts` implementing `FareProvider` (find the source's own
city id from name, country and position; map to `Fare`: one adult, cheapest-first not needed), add a line to
`registry` in `prices/index.ts`, put the name in a `FARES_*` list. An empty list (`FARES_FLIGHT=`) turns a mode
off; an unknown name stops the server at start. Each source has mapping tests on its real answer
(`prices/providers.test.ts`, `prices/fixtures/`).

| Source | Modes | Endpoint (no key) | City lookup | Notes |
| ------ | ----- | ----------------- | ----------- | ----- |
| Kiwi.com | flight | `api.skypicker.com/umbrella/v2/graphql` (the site's own) | `places` by name, same country, ≤ 40 km | every airline incl. Ryanair, Wizz Air; no self-transfer; a town without an airport city (Fulda) gets no flights |
| FlixBus | bus, train (FlixTrain) | `global.api.flixbus.com/search/service/v4/search` | autocomplete, same country, ≤ 30 km | price with the platform fee |
| RegioJet | train, bus | `brn-ybus-pubapi.sa.cz/restapi` | the whole city list (one request, 24 h), by name or any alias (Praha / Prague) | CZ, SK, AT, HU, PL and more; `priceFrom` of the cheapest class; a coach + train route counts as a coach |
| Trenitalia | train | `lefrecce.it/Channels.Website.BFF.WEB/website` | location search (no positions): only entries named like the city ("Milano ( Tutte le stazioni )", "Milano Centrale" - never "Milazzo" for "Mila"), the "all stations" one first | Italy only; trains from 05:00 |

Answers are cached **30 min** per source and journey (failures are not); city ids 7 days. Cache keys hold the
position rounded to 0.1°, so namesakes (Frankfurt am Main / Frankfurt (Oder)) never share an id or an answer.
One mode's whole chain has **20 s**; a source still running then, and those after it, are `failed` with "out of time". Each result lists what
happened with every source (`found`, `none`, `not-covered`, `failed` + message). Live check:
`npm run prices -w server -- "Praha,CZ,50.0875,14.4214" "Wien,AT,48.2082,16.3738" 2026-12-05`.

Not covered yet: long-distance trains of countries without an open search (DB, ÖBB, SNCF, ČD across borders) - a
Trainline source (maviapi, key) is planned as the last train fallback.

## Big cities for a suggested route (diploma, "Travel Europe")

`server/src/suggest/cities.json` - built once by `npm run build-cities -w server` from **Wikidata (CC0)** through the
QLever SPARQL endpoint (University of Freiburg): cities (Q515 and subclasses; Dutch municipalities, as Dutch cities are
typed so) of ≥ 100 000 people, not dissolved, with population and position; administrative areas typed as cities
("Metropolis of Lyon") left out. 02.12.2026: 447 cities, 33 countries, 2 s. query.wikidata.org timed out at 60 s the
same day - which is why the list is a file in the repository, not a request per user. Photon (place=city around a
country) was tried first: 50 nearest only, no population - Milan, Berlin, Munich missing.

## Trip routes and places to sleep (diploma, "Travel Europe")

**Routes** - `JourneyPlanner` (`transit/types.ts`, `JOURNEY_PLANNER`, Transitous): `findCities(text)` →
`/api/v1/geocode?type=PLACE`, settlements only (city, town, village, `place_N`), with country and region;
`journeys({from, to, departure, count})` → `/api/v5/plan` with **every** mode (ICE, coaches, metro - unlike the
regional one-to-all), walks left out. When the city points give no journey, once more between the cities' main
stations (`geocode type=STOP` by the city's name near its point, the first with a rail mode within 15 km): on
02.12.2026 Praha's Old Town Square gave 0 journeys to anywhere while Praha hl.n. had them. Live 02.12.2026: Fulda → Praha on 12.12 - 3 journeys (5 h 36 min - 6 h 9 min,
ICE + FlixBus via Dresden, 1-3 transfers) in 0.5 s; "Praha" - the capital first, 0.17 s. Light requests, one per leg
on a user's action.

**Places to sleep** - `StayProvider` (`stays/types.ts`, `STAYS_PROVIDER`, Photon): hostels, hotels and guest houses
from OpenStreetMap around the city centre, `photon.komoot.io/reverse` with `osm_tag=tourism:hostel|hotel|guest_house`
(no key, fair use, ODbL attribution). Live 02.12.2026: Praha, 3 km - 30 places in 0.2 s; Fulda - 30 in 0.8 s.
No prices here: `stays/links.ts` gives Booking and Airbnb searches with the city and dates.

**Live prices of places to sleep** (08.12.2026, the owner's choice) - `StayPriceProvider` (`stays/types.ts`,
`STAY_PRICES`, default all): every source is asked at once for the city, the nights and the travellers; the offers
come cheapest first, a price is for the whole party, one night.
- **Hostelworld** (`stays/hostelworld.ts`) - hostels and some hotels, the mobile app's API, no key:
  `api.m.hostelworld.com/2.2/cities/{id}/properties/?date-start&num-nights&currency=EUR` → each property's lowest
  price a night for a dorm bed and a private room; the party's price = the cheaper of a bed per guest or one private
  room (for 1-2 guests). A city only by Hostelworld's own id - no public search by name (02.12.2026: `/suggestions/`,
  `/search/`, `/autocomplete/` - 404) - so the ids of **42 cities** were read once by hand from their public pages
  (`hostels/europe/<country>/<city>/` holds `type=city&id=…`) into `stays/hostelworld-cities.ts`, the centre = the
  median of the properties' positions; a trip's city matches within 20 km in the same country. Live 08.12.2026:
  Praha, 15-17.01.2027 - 46 properties, a dorm bed from 11,77 €, 0.7 s. Not in the table (Kassel - not on
  Hostelworld at all) → no Hostelworld prices.
- **LiteAPI** (Nuitée, `stays/liteapi.ts`) - hotels, an official API; a free sandbox key without a card
  (`LITEAPI_KEY`; none → the source is off). `POST api.liteapi.travel/v3.0/hotels/rates` with the city's point
  (5 km), the dates, `currency=EUR`, `guestNationality=DE` (required; the app does not ask it), rooms of two adults,
  `maxRatesPerHotel=1`; the answer's `offerRetailRate` is for the whole stay and all rooms → a night = ÷ nights. A
  public price is never below the hotel's `suggestedSellingPrice` (the docs' display rule), so the higher is shown.
  Free within a 5000:1 search-to-book ratio, sandbox 5 requests a second. The app never books, so the server asks
  at most `LITEAPI_DAILY_LIMIT` (100) times in 24 hours, then only hostels; the start log says the key's kind
  ("SANDBOX key" for `sand_…`) - the site does not. Rebranded **Nuitée Connect** (signup connect.nuitee.com, 18.12.2026). Docs read 08.12.2026 (docs.nuitee.com:
  reference/post_hotels-rates, rate-limiting, api-pricing-usage-costs, revenue-management-and-commission); no live
  answer yet - the test (`stays/prices.test.ts`) follows the documented shape.
- **Not used:** Airbnb - only through its site's internal GraphQL with a TLS mask against its bot protection;
  Booking.com - a contract-only API (Demand API for partners), its search page answers bots with a challenge.
Without any offer the traveller types the price per night, as before.
Overpass (OSM's own query API) did not answer from here on 02.12.2026 (two servers, 40-60 s) - hence Photon.

## Transitous (current provider of transit, localities and trip routes)

[Transitous](https://transitous.org) is a free, community-run [MOTIS](https://github.com/motis-project/motis)
instance with European timetables. No key.

| Endpoint | What for | Weight |
| -------- | -------- | ------ |
| `GET /api/v6/one-to-all` | every stop reachable within N minutes | **heavy** - only on a user's search, cached |
| `GET /api/v1/geocode` (`type=STOP`) | origin search | light |
| `GET /api/v1/reverse-geocode` (`type=STOP`) | the municipality of a station (OSM admin areas) | light, cached forever |
| `GET /api/v1/geocode` (`type=PLACE`) | is that municipality a town or a village (OSM place category) | light, cached forever |

**Usage policy** ([transitous.org/api](https://transitous.org/api/), checked 17.11.2026) and how we follow it:

| Policy | Here |
| ------ | ---- |
| open-source, non-commercial | MIT, no ads or subscriptions |
| User-Agent with name, version, contact | `WanderBuddy/<VERSION> (+https://wander-buddy.zebaro.dev)` |
| heavy requests (`/one-to-all` etc.) light, coordinate above ~720 / 24 h | one-to-all only when a user searches; answers cached 6 h; one new search = one one-to-all; at most **30 new (uncached) searches a minute and 500 in 24 hours for the whole server** (below the ~720, counted in memory - a restart starts afresh) - beyond that `429 busy` (joining an identical search already running is free) |
| link to the sources page, OpenStreetMap attribution | footer of the site |

### Query

`one=<lat>,<lon>`, `time=<departure, UTC>`, `maxTravelTime=<minutes>`, `arriveBy=false`,
`transitModes=REGIONAL_FAST_RAIL,REGIONAL_RAIL,SUBURBAN,BUS,TRAM,SUBWAY,FERRY` - what the Deutschland-Ticket
covers (no high-speed, long-distance, night trains, coaches, planes).

`duration` in the answer counts from the departure time, **waiting for the first vehicle included**; `k` is the
number of vehicles used (transfers = k - 1).

## From stops to towns

One search from Fulda (Sat 21.11.2026 09:00, 120 min) returns about **3 600 stops** (1.2 MB). The server turns them
into about **30 towns**:

1. **Rail stops only** (~730): a day trip goes to a town with a station. A town reachable only by bus is not shown.
2. **Merge stops within 400 m** (~130 stations): platforms and the same station from several timetable feeds.
3. **Municipality of each station**: OSM admin level 8 (Gemeinde/Stadt), or level 6 for a city that is its own
   district (Frankfurt, Kassel, Hanau, Würzburg) - districts (Landkreis, ...-Kreis) are never taken for a town.
4. **Town or village**: OSM place category of the municipality - `city`/`town` → town, anything else → village.
   Villages are hidden unless `villages=true`.
5. **Fastest station per town**, sorted by minutes. Stations belong to one town when the town names match and the
   town centres are **at most 15 km** apart; two towns with the same name farther apart (two "Neuhof"s) stay two
   entries. The origin's own town is left out only when its centre is within 15 km of the origin town's centre - a namesake far
   away stays in.

City ids are slugs of the name (`bad-hersfeld`). When several towns in one answer share a name, each of them gets
its centre added (`neuhof-5045-961`, `neuhof-5135-961`), so a town keeps its id whichever of them is faster to reach.
The AI verdict refers to cities by them; the player's visited towns are counted by name and place, not by id.

## Caching

| What | Where | How long | Why |
| ---- | ----- | -------- | --- |
| whole answer of `/api/reachable` | memory | 6 h (2 min if some towns could not be looked up) | the heaviest request; `x-cache: HIT/MISS` header |
| origin name → station | memory | 24 h | the same names are searched again and again |
| station suggestions (`/api/stations`) | memory | 24 h | the same letters are typed again and again |
| origin point → town | memory only | 24 h | an origin can be the user's own location - never written to disk |
| station → town | `STATE_DIR/localities.<resolver>.v2.json` (Docker volume `wander-buddy-state`) | forever | towns do not move; survives restarts and deploys; one file per resolver |
| station → "no town" | memory | 24 h | retried later, never stored for good |

Identical requests that arrive while the first is still running wait for it instead of asking the source again
(a double click, two users searching the same at once). A shared station lookup that fails counts as a gap for
every search waiting on it, so each of them gets the short 2-min cache. The stores on disk are rewritten only when
something changed (a search that learnt nothing new does not touch the file). If a store cannot be saved, the
answer is still given.

Measured locally on 17.11.2026 (Fulda, 120 min):

| Case | Time | Geocoder lookups |
| ---- | ---- | ---------------- |
| first search ever (cold) | 13.2 s | 132 |
| two identical cold searches at once | 13.3 s each | 132 in total (shared) |
| same search again | 0.004 s | 0 |
| new departure time, towns known | 1.4-1.8 s | 0-17 |

## Weather - Open-Meteo

[Open-Meteo](https://open-meteo.com) - no key; free for non-commercial use (no ads or subscriptions; education is
named as non-commercial); data CC BY 4.0 → credit in the footer. Limits (terms, 17.11.2026): under 10 000 calls a
day, 5 000 an hour, 600 a minute.

- `GET /v1/forecast` with **all towns of a search in one call** (comma lists of latitude/longitude, 50 per call):
  `weather_code` (WMO), max/min temperature, precipitation probability and sum, max wind, sunshine duration,
  `timezone=auto` (each town's own day: Riga's, Berlin's), `start_date = end_date = the trip day`.
- Forecasts reach **15 days ahead**. A later (or past) day is not an error: `enrichment.weather = "out_of_range"`,
  each town's `weather` is `null`. Source down → `"unavailable"`, the rest of the answer still comes.
- Looked up at the **town centre**. Cached 1 h per day and point (memory).

## Places - OpenTripMap

[OpenTripMap](https://dev.opentripmap.org) - free plan: non-commercial, 5 000 requests a day, 10 a second; data
ODbL (OpenStreetMap, Wikidata, Wikipedia) → credit in the footer. Key: `OPENTRIPMAP_API_KEY` (none → no places).

- `GET /0.1/en/places/radius` three times per town, **3 km around the town centre**: sights
  (`museums,historic,architecture,natural,cultural,religion`, rating 2+, up to 8), cafés (up to 3), and
  `format=count` of the sights rated 3 - **how many there are in all** (`sightsTotal`: Frankfurt 265,
  Kassel 100, Sontra 1). The scoring uses that count; the list alone could not tell a town from a city.
- Unnamed objects dropped; one entry per name (a railway or a park can come in many pieces).
- Categories for the app: `museum`, `historic`, `architecture`, `nature`, `culture`, `food`, `other`;
  rating 1-3 (their "heritage" ratings 5-7 / "1h"-"3h" become 1-3).
- **Their limiter is stricter than 10/s in bursts**: at 8/s about 4 of 62 calls still got `429`. Now requests are
  spaced to **5 a second** and a `429` is retried twice (after 1 s and 2 s) → 0 failures in a cold search of 31 towns.
- Found places are kept **30 days** in `STATE_DIR/places.<provider>.v2.json` (Docker volume): sights hardly change, and
  a deploy does not cost the daily quota again. Lists older than 30 days are dropped when the server starts, so the
  file does not grow for ever. A failed town is not stored and is asked again next time.
- **Quota protection** (code review, 17.11.2026): places are asked only for towns, **never for villages** (even with
  `villages=true`), and for at most **40 towns per search**, fastest first - one anonymous request with
  `maxMinutes=180&villages=true` cannot spend the day's 5 000 calls. The rest get `places: []`
  (`enrichment.placesSkipped` counts them).
- **Circuit breaker**: after **3 failures in a row** (source down, or the day's quota spent) the places source is left
  alone for **10 minutes**; meanwhile stored (even outdated) or empty lists are served and
  `enrichment.placesPaused` is `true`. Without it a dead source got ~186 requests per search.
- `x-cache` on `/api/destinations` tells about the reachability part only; weather and places have their own caches.

## Town centre vs fastest station

The time to a town is the time to its **fastest** station - sometimes a suburban stop (Eisenach → "Hörschel Hp",
Frankfurt → "Frankfurt (Main) Süd"). Weather and places around that stop gave the suburb (Hörschel churches instead of
the old town). So the locality resolver also returns the town's **centre** - its place node in OSM - and weather and
places are looked up there. With it Eisenach gets Georgenkirche, Stadtschloss and Rathaus; Frankfurt gets the Römer.

## `/api/destinations` - measured locally 17.11.2026

Fulda, Sat 21.11.2026 09:00, 120 min → 31 towns, every one with weather and places, 0 failures.

| Case | Time | What was asked |
| ---- | ---- | -------------- |
| first search ever (nothing known) | 29 s | one-to-all, 132 station lookups, 1 weather call, 62 places calls |
| same search again | 0.009 s | nothing |
| another departure time (towns, places known) | 0.5 s | one-to-all + weather from cache |

## Origin search safety

Geocoders are fuzzy: "Atlantisxyz" once came back as "Atlantic Av" in New York and started a search there.
So an origin must be in `ORIGIN_COUNTRIES` (default `DE,AT,LV,BE` since D12) and every word of the query (3+ letters) must start a
word of the station name. Otherwise the API answers `404 origin_not_found` without a routing request.

A start given as `lat`/`lon` is checked against rough boxes of the `ORIGIN_COUNTRIES` (`COUNTRY_BOXES` in
`reachability.ts`: DE, AT, CH, NL, BE, LU, DK, CZ, PL, FR): a point outside every allowed country's box gets
`400 origin_outside` before any request; a country without a box is not checked. An empty `lat=` or `lon=` is
`400 bad_request` (it must not become the point 0,0).

**The origin's country decides the transport** (D12, the owner's decision 02.12.2026): from Germany - regional
transport only (`transitModes` = regional, the Deutschland-Ticket, as in the coursework); from anywhere else (Austria)
- every train and coach (no `transitModes`: ICE, Railjet, long-distance coaches). A named origin has its country from
the geocoder; a point - from the boxes, and where they overlap (Salzburg, Passau) from `country=` the app sends from
the student's profile, else Germany. The answer says `transport: regional | all`; caches of reachability and of the
verdict keep the two apart; the AI is told which. Live, 02.12.2026: from Wien, Sat 09:00, 120 min - 55 towns
(St. Pölten 46 min), 45 s cold.
Latvia (`LV`, every mode too), 02.12.2026: from Rīga, Sat 09:00 - 120 min 9 towns (Jūrmala 54, Jelgava 73), 180 min
14 (Sigulda 130, Cēsis 172); towns come from railway stations, so bus-only towns (Ventspils, Kuldīga) are not listed.
OSM in Latvia has no admin levels 8 or 6: a state city is level 5 ("Rīga"), a town level 7 inside its "novads"
(`municipalityOf`). Of two stops with one name the geocoder's railway station is taken first ("Rīga" gave a
Lithuanian coach stop before the station).
Belgium (`BE`, every mode too), 02.12.2026: from Bruxelles-Central, Sat 09:10 - 120 min 140 towns (Leuven 36,
Gent 51, Mechelen 54, Liège 61), ≈ 32 000 stops, 365 stations. Two things the Belgian data needed: big cities come
from the geocoder as `place_N` (Gent: `place_6`) - a town, not a village; and the 19 communes of the capital region
(Schaerbeek, Ixelles, ...) are one city, "Bruxelles - Brussel" (`municipalityOf`), so a search from Brussels does not
list its own districts. Station towns kept around Belgium before these fixes are looked up again once, on the first start after them (a marker file in `state/`, `index.ts`); Brussels' centre is fixed (Grand-Place).

`/api/stations` takes `q` of 2-100 characters (anything else is `400 bad_request`).
