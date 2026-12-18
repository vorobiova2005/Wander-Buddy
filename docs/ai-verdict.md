# 🤖 AI verdict

The formula ranks; the AI explains. `GET /api/verdict` takes the best towns by score, gives them to a language model
with their ids, and gets back a **verdict**: top 3, a comparison, warnings, a plan for the day as a quest and a line
of the companion character. The answer is checked before anyone sees it. Code: `server/src/verdict.ts`,
`server/src/ai/`.

## Data → computation → AI

```
 🚆 Transitous ─┐
 🌤️ Open-Meteo ─┼─► towns + weather + places ─► 🧮 score (formula 3.1) ─► top 5 candidates with ids
 🏰 OpenTripMap ┘                                                              │
                                                                               ▼
                                                     🤖 AI (Groq, JSON mode, schema in the prompt)
                                                                               │
                                                     ✅ check: JSON → schema → every id from the candidates
                                                          │ ok                       │ wrong → ask once more,
                                                          ▼                          ▼  telling what was wrong
                                                     verdict              still wrong / AI down / no key
                                                                                     ▼
                                                                      verdict: null, fallback = ranking by score
```

The user always gets an answer: without the AI it is the formula's ranking (`fallback`), never an error.

## Why ids

The model may only **choose** among the candidates and must name towns (`hunfeld`) and places (`otm:N1637963470`)
by the ids it was given, so a check can follow each id back. What the server checks is the **form**: the schema,
the ids (they exist and fit: the quest city is the first of the top, the quest's places belong to it), the order
of the quest times, no ids and no Russian letters in the texts. The **content** of the texts is not checked: a
sentence may still say something the data does not (a restaurant without a `placeId` passes, 02.12.2026). The prompt
forbids naming places that are not given; checking the content against the data is for the diploma.

## Checking the content, and the research log

Beyond the ids, `checkVerdict` checks what the texts claim against the data:

| Check | Rejects | Reason code |
| ----- | ------- | ----------- |
| Temperatures | a temperature in any text ("+20°", "1,5 °C", "мінус 3 градуси") outside the candidates' forecast (lowest min .. highest max, ± 2°); beyond ±50 it is an angle and ignored | `temperature` |

A rejected answer is asked again once, as for a wrong id (see *Failures and limits*).

**Flags** (`verdictFlags`) mark an accepted verdict without rejecting it - heuristics whose precision is measured
first: `unknown_name` - a capitalised Latin word (the texts are Ukrainian, so a German name) that is in no given
town, station or place name, nor the origin (RE/RB/DB, Deutschland-Ticket are ignored). It catches made-up sights,
but also adjectives ("Hünfelder") and misspellings ("Roß-Berg").

**The log.** Every verdict asked of the AI is one JSON line in `$STATE_DIR/ai-stats.v1.jsonl` (`server/src/ai-stats.ts`):
time, provider, model, the typed origin's **town** (`(location)` for "Я тут" - a user's own location is never
written to disk, not even its town), date, departure, limit, number of candidates,
status, `tries` (the problems of each answer, `[]` = accepted), flags, duration. Cache hits are not logged.

**Reading it.** `GET /api/admin/ai-stats?days=7` with `Authorization: Bearer $ADMIN_TOKEN` (no `ADMIN_TOKEN` → no
route) answers the summary: verdicts by status, answers and rejected answers (`rejectedShare`), accepted on the first
/ second try, reason codes (once per answer), flags, and the latest 20 verdicts worth reading by hand. From the shell:
`npm run stats -w server [-- days]` (`BASE=` for another server; the token from `Code/.env`); production -
`npm run stats:prod -w server` (the token `ADMIN_TOKEN_PROD`).

## The language (diploma, D07)

The AI writes in the app's language: `GET /api/verdict?…&lang=uk|en` (default `uk`; the web app sends its own).
`systemPrompt(lang, transport)` swaps the language rule, the examples of the imperative and (D12) the transport line - `regional`: "by regional transport (Deutschland-Ticket)", `all` (Austria): "by train or coach (any, long-distance too)"; the role is "exchange students in Europe"; everything else - ids, names
as on the map, the schema - is the same. The language is checked like an id (`wrongLanguage`): Ukrainian - no ё, ы,
э, ъ, and (09.12.2026) no word that shows the student's gender (`gendered`: an adjective like "вільний / готова" a few
words after «ти», a past-tense verb right after «ти» - "ти зробив", "Готовий/Готова" opening a sentence; a live answer on
02.12.2026 had «Ти вже майже вільний»; the same check in the trip and week plans); English - no Cyrillic at all. Temperatures are read in both ("мінус 3 градуси", "minus 3 degrees"). The flag
`unknown_name` (a capitalised Latin word = a German name) only makes sense in a Cyrillic text: Ukrainian answers
only. The language is part of the cache key and of every line of the research log (`lang`), so the numbers of the two
languages are counted apart (`/api/admin/ai-stats?lang=en`, `npm run stats -w server -- 7 verdict en`; Ukrainian by
default, so the series from before English stays comparable). First English answer (24.11.2026, `openai/gpt-oss-120b`): accepted at the first try, 2.2 s.

## The answer schema

`VerdictSchema` (zod) in `server/src/ai/types.ts`; the same schema goes to the model as JSON Schema
(`VERDICT_JSON_SCHEMA`).

| Field | Content | Rules |
| ----- | ------- | ----- |
| `top[]` | `{ id, reason }` | 1-3, ids of candidates, no repeats |
| `comparison` | text | ≤ 600 characters |
| `warnings[]` | `{ id?, text }` | ≤ 5; `id` - a candidate, or none for general advice |
| `quest` | `{ cityId, title, steps[] }` | `cityId` = `top[0].id`; 3-8 steps |
| `quest.steps[]` | `{ time, title, placeId?, description, xp }` | `time` HH:MM; `placeId` - a place of that city; `xp` 5-100 |
| `character` | `{ mood, line }` | mood: `happy` · `excited` · `thoughtful` · `worried` |

All texts in the UI language (Ukrainian; English with `lang=en` - [above](#the-language-diploma-d07)).

## The prompt

System message (`SYSTEM_PROMPT` in `verdict.ts`), in English for the model, asking for Ukrainian texts:

- the role: Wander Buddy, a cheerful companion for exchange students in Europe; day trips with the Deutschland-Ticket (from Germany) or by any train or coach (from Austria);
- the candidates are already ranked by the formula (score and its parts are given);
- choose only among them and use only the given ids in the id fields; follow the ranking unless there is a clear
  reason, and say it;
- texts are for people: names of towns and places, never an id; quest steps are a plan for the day - imperative or
  future tense, never past;
- Ukrainian words ("кава", not "кофе") and never the letters ё, ы, э, ъ;
- names of towns and places exactly as given in the candidates - the original German name, as on the map and on
  signs ("Kloster Schlüchtern"), not translated or transliterated;
- name only the places given in "places" and "cafes" - never invent a restaurant or café, never name one known from
  elsewhere; with no café given, the break goes without a name;
- warnings about rain, cold, long trips and transfers, always a reminder to check the train back;
- the quest starts at the arrival time in the first destination, has a lunch or coffee break, xp by effort;
- answer with one JSON object matching the JSON Schema that follows.

User message - the search and the candidates as JSON. One candidate from the real request below:

```json
{
  "origin": "Fulda",
  "date": "2026-11-21",
  "departure": "09:00",
  "maxMinutes": 120,
  "candidates": [
    {
      "id": "hunfeld",
      "name": "Hünfeld",
      "kind": "town",
      "minutes": 35,
      "transfers": 0,
      "arrival": "09:35",
      "station": "Hünfeld Bahnhof",
      "score": {
        "total": 62.8,
        "parts": {
          "trip": 0.708,
          "weather": 0.628,
          "places": 0.52
        },
        "weatherUnknown": false,
        "placesUnknown": false
      },
      "weather": {
        "code": 61,
        "tempMin": 1.2,
        "tempMax": 7.2,
        "rainChance": 39,
        "sunshineHours": 8
      },
      "sightsTotal": 6,
      "places": [
        {
          "id": "otm:N1637963470",
          "name": "Konrad-Zuse-Museum",
          "category": "museum"
        },
        {
          "id": "otm:W89743754",
          "name": "St. Jakobus",
          "category": "architecture"
        },
        {
          "id": "otm:Q106646394",
          "name": "Heilig-Kreuz-Kirche",
          "category": "architecture"
        },
        {
          "id": "otm:N1720838106",
          "name": "St. Bonifatiuskloster",
          "category": "architecture"
        },
        {
          "id": "otm:N7576018388",
          "name": "Roß-Berg",
          "category": "nature"
        },
        {
          "id": "otm:W346615598",
          "name": "St. Antonius",
          "category": "architecture"
        },
        {
          "id": "otm:Q11786767",
          "name": "Museum Modern Art Hünfeld",
          "category": "museum"
        },
        {
          "id": "otm:N1637963444",
          "name": "Kirschberg",
          "category": "nature"
        }
      ],
      "cafes": [
        {
          "id": "otm:W208974969",
          "name": "Happ",
          "category": "food"
        },
        {
          "id": "otm:W208972844",
          "name": "Eiscafe Venezia",
          "category": "food"
        },
        {
          "id": "otm:N3441941752",
          "name": "Cafeteria im Hallenbad Hünfeld",
          "category": "food"
        }
      ]
    },
    "… 4 more candidates of the same shape"
  ]
}
```

## A real answer

Fulda, Saturday 21.11.2026, 09:00, up to 120 min; model `openai/gpt-oss-120b` on Groq, 17.11.2026;
passed the schema and the id check on the first try (`ai.status = "ok"`). Recorded before the rule on place names
(18.11.2026): the translated names below ("Музей Конрада Цузе") are now asked for in the original German instead -
on 18.11.2026 the same search gave "Kloster Schlüchtern", "Lauterschlösschen".

```json
{
  "top": [
    {
      "id": "hunfeld",
      "reason": "Найвища оцінка (62.8), найкоротша поїздка (35 хв) і хороший баланс музеїв і природи."
    },
    {
      "id": "schluchtern",
      "reason": "Дуже хороший бал (61.7), подорож 42 хв, цікаві історичні та природні пам'ятки."
    },
    {
      "id": "steinau-an-der-strasse",
      "reason": "Бал 60.4, поїздка 47 хв, замок і багато природних маршрутів."
    }
  ],
  "comparison": "Hünfeld – найкоротша подорож (35 хв) і найвища загальна оцінка, погода прохолодна, дощ 39 %, 6 цікавих місць, серед яких музей та природа. Schlüchtern – 42 хв, трохи холодніше, дощ 49 %, 7 пам'яток, включаючи синагогу та музей. Steinau an der Straße – 47 хв, схожа погода, дощ 49 %, 7 пам'яток, зокрема замок і природні стежки. Всі три пропонують поєднання культури та природи, але Hünfeld найзручніше за часом і має найвищий бал.",
  "warnings": [
    {
      "id": "hunfeld",
      "text": "Температура 1‑7 °C, можливий дощ – одягайте теплі речі та візьміть парасолю."
    },
    {
      "id": "schluchtern",
      "text": "Температура 2‑8 °C, шанс дощу 49 % – підготуйтесь до вологого погоди."
    },
    {
      "id": "steinau-an-der-strasse",
      "text": "Температура 1.8‑8.5 °C, шанс дощу 49 % – не забудьте водонепроникний плащ."
    },
    {
      "text": "Переконайтеся, що ви знаєте час останнього поїзда назад у Фульду ввечері."
    }
  ],
  "quest": {
    "cityId": "hunfeld",
    "title": "Дослідження Hünfeld",
    "steps": [
      {
        "time": "09:35",
        "title": "Прибуття на станцію",
        "description": "Виходимо з Hünfeld Bahnhof, готові до пригод.",
        "xp": 10
      },
      {
        "time": "09:50",
        "title": "Музей Конрада Цузе",
        "placeId": "otm:N1637963470",
        "description": "Досліджуємо історію обчислювальної техніки.",
        "xp": 20
      },
      {
        "time": "11:30",
        "title": "Прогулянка до Roß‑Berg",
        "placeId": "otm:N7576018388",
        "description": "Насолоджуємося природою та панорамними видами.",
        "xp": 25
      },
      {
        "time": "13:00",
        "title": "Кава та обід",
        "description": "Зупиняємося у затишній кав'ярні в центрі.",
        "xp": 15
      },
      {
        "time": "14:30",
        "title": "Музей сучасного мистецтва",
        "placeId": "otm:Q11786767",
        "description": "Оцінюємо сучасні експозиції.",
        "xp": 20
      },
      {
        "time": "16:00",
        "title": "Повернення до станції",
        "description": "Готуємось до поїзда назад.",
        "xp": 10
      }
    ]
  },
  "character": {
    "mood": "excited",
    "line": "Готові до незабутньої подорожі!"
  }
}
```

## Failures and limits

| Case | `ai.status` | What the user gets |
| ---- | ----------- | ------------------ |
| no `GROQ_API_KEY` or `AI_PROVIDER=none` | `disabled` | the ranking (`fallback`) |
| Groq down, its own timeout, 429 | `unavailable` | the ranking; **the AI is paused for 60 s for every search** |
| Groq `400 json_validate_failed` (the model broke the JSON mode - it happens now and then, 03.12.2026) | asked once more, like an answer that fails the checks (`AiBadAnswerError`; the next try is told "the answer was not one valid JSON object"); twice - `invalid` | **no pause** for others; the same in the trip plan and the week plan. Other errors log Groq's own code (`HTTP 400 context_length_exceeded: …`), never the key |
| our 40 s budget runs out (the AI is slow this once) | `unavailable` on the first try, `invalid` on the second (`problems` say "did not answer in time") | the ranking; kept 2 min; **no pause** for others |
| a search while the AI is paused | `unavailable` | the ranking, without asking the AI |
| more than **1 new verdict this minute** for the whole server | `unavailable` (`problems: ["too many new verdicts this minute"]`) | the ranking; kept 10 s (a slot frees up soon) |
| answer not JSON / breaks the schema / unknown ids / fails a check below | (asked once more with the problems) | |
| … wrong again, or under 5 s of the budget left for the second try | `invalid` + `problems[]` | the ranking; not asked again for 2 min |
| no towns reachable | `no_candidates` | empty lists |
| checked verdict | `ok` | the verdict; reused for 6 h |

Groq free plan (17.11.2026): 1 000 requests a day and 8 000 tokens a minute per model. **One verdict costs
≈ 4 000 tokens** (measured 03.12.2026 with the cafés given apart: 3 029 in + 1 011 out = 4 040, `reasoning_effort:
low`; before them 2 428 + 948 ≈ 3 400). So the server starts **one new verdict a minute** (`verdictsPerMinute`):
20 calls a minute (until v0.6.1) were ~68 000 tokens against the 8 000. The second try of a verdict is not counted:
it is rare, and if Groq refuses it for the quota, the AI pauses for 60 s and the user gets the ranking. Besides the
limit: the cache (6 h), the shared in-flight call for identical requests, the pause after a failure. Each call logs
its token use.

**Time budget:** both tries together get at most **40 s** (the web proxy waits 90 s for the whole request, and the
towns may already have taken part of it). The rest of the budget goes to the provider as an `AbortSignal`; Groq's
own per-call timeout (45 s) stays as a backstop. Past the budget the user gets the ranking, not an error page.

**Incomplete data** (towns that could not be looked up, weather unavailable, places failed or paused): the verdict
is still made, but kept only 2 min, and the answer carries `enrichment` - the UI can tell "no weather" from "nice
weather".

**Structure checks beyond the schema** (cheap now, a base for the diploma's content checks):

- quest steps go forward in time from the arrival in the quest city, also past midnight after a late train
  (arrival 23:10 → a step at 00:20 is 70 min later, in order); the first step is not before the arrival and the
  last one is at most **16 h** after it;
- no text field contains an id (a city id or a place id like `otm:…`) - ids go only into the id fields;
- no text field contains ё, ы, э or ъ - letters Ukrainian does not have ("Лаутершлёсчен" is asked again).

**Swappable:** the source is `AiProvider` (`completeJson(messages, signal?)` - `signal` ends the wait early),
chosen with `AI_PROVIDER`; the model with
`GROQ_MODEL` (default `openai/gpt-oss-120b`; also available: `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`).

## Measured locally 17.11.2026

| Case | Time |
| ---- | ---- |
| verdict, towns and places already known (default reasoning) | 11.1 s (≈ 10 s of it the model) |
| the same with `reasoning_effort: low` | 5.9 s, 3 376 tokens |
| same request again | 0.004 s |
