# 🎨 UI

Mockups: **[Wander Buddy in Figma](https://www.figma.com/design/eHJRa1GYGJOchFUhApeLTm/Wander-Buddy)** - the source of truth
for how the app looks. The web app (step 07) is built from it.

## Pages of the Figma file

| Page | What is there |
| ---- | ------------- |
| 🎨 Основи | design tokens as Figma variables (collection "Wander Buddy"): 13 colors, 6 spacings, 4 radii; 7 text styles |
| 🧑‍🚀 Вандер | the companion character, a component with 11 moods |
| 🧩 Компоненти | Кнопка (primary/secondary), Чіп (neutral/primary/accent), Репліка Вандера, Картка міста, Крок квесту (todo/done), Шкала досвіду, Нижнє меню, Верхнє меню (desktop) |
| 📱 Екрани | 1 Пошук · 2 Результати (map, AI verdict, top 3, warnings) · 3 Квест (steps with XP) · 4 Прогрес (level, visited towns, badges) - phone 390 px (mobile first) and desktop 1440 px (D1-D4) |

Texts on screens 2-3 are a real `/api/verdict` answer from production (v0.4.0, Fulda, Sat 21.11.2026).

## Screen sizes

| Width | Layout |
| ----- | ------ |
| < 1024 px | one column; a slim header on every screen (app name, level, **account**: "Увійти" for a guest, the first letter of the name with the sync state when signed in - not on the account screen itself), the bottom bar; on tablets the column is at most 640 px, centred; `scroll-padding-bottom` keeps a scrolled-to field above the bottom bar |
| ≥ 1024 px | top bar (logo, tabs, level, account - as on phones), content up to 1200 px; two columns: map or hero on the left, the decision on the right; the results map stays in view while the list scrolls |

The same components and tokens on both; checked by the e2e test on a Pixel 7 and a 1440 × 900 desktop (no sideways
scrolling, the right navigation).

Tabs: Пошук, Мапа, Прогрес. **Мапа appears only once there is a map** - with results or a quest on screen, or a
search earlier in this browser tab - and pops in (`animate-pop`); before the first search it would only lead back to
the search and look broken.

## In the web app

| Screen | What happens |
| ------ | ------------ |
| Пошук | where from (station suggestions from `/api/stations`, or "Я тут" - the browser's location), this weekend's days or another date, departure time, travel limit 30 min - 3 h. The form starts from the search of this tab's last results (origin, "Я тут" point and day included; a day already past is not taken), else from the last visit's town, time and limit. On a device not set to German time a "за місцевим часом там, звідки їдеш" hint stands next to the departure time - it is read on the clock of the start (`zoneOf` of the start's country: Europe/Riga for Latvia, else Europe/Berlin), and the arrivals and the quest are shown on that clock (the answer's `zone`) |
| Результати | the towns appear first, then Вандер's verdict; the map shows the start, the top 3 (orange) and two more; the other towns only when their list is open; pointing at a card highlights its pin; a card or a pin opens the town's quest |
| Квест | the AI's plan for its first town, for any other town a plan from its places (arrival, sights, a café, the way back); the search's "Скільки годин у місті" (2-10, `hours` in the link when not 6) sets the places to see - about 1.5 h a place and an hour for lunch (`sightsFor`: 2 h → 1, 6 h → 3, 10 h → 6), the AI's plan too (`fitQuest`: the least famous ones go, the town's best ones left come before the way back); the places to see go in the order of one walk from the station (`walkQuest`: nearest next, crossings untangled; each slot keeps its time, lunch stays), under each step "≈ N м · M хв пішки до наступного місця" (straight line × 1.3 at 4.5 km/h, `web/src/lib/walk.ts`) and the map draws the walk as a dashed line (D14f); before the first tick each place has "✕ Прибрати" / "⇄ Замінити" and the town's other places are offered under "Можна додати:"; the changes and the number of places are kept in this browser per quest (`wb.questEdits`, last 30, `web/src/lib/questEdits.ts`), "Як було спочатку" undoes them (D14g); "Обід на маршруті" - "Швидко й дешево" / "Гарне кафе" / "Не треба" (tap again - the plan's lunch; one choice for quests and Travel Europe, `wb.lunch`): the lunch step becomes the nearest such place between the places around it, or goes (D14h, [trip.md](trip.md#lunch-on-the-way-d14h)); "Що цікавить" (architecture, museums, history, nature, culture; any number, none - all; `interests` in the link) - places of other kinds leave the quest when the town has liked ones, the liked ones come first among the added, the most famous first (`web/src/lib/interests.ts`; the same choice in Travel Europe); "+ Ще місце / − Менше місць" until the first tick, then the plan is kept; a step is done by tapping it (tap again to undo), "+XP" pops up; each place and the town have "На мапі ↗" (Google Maps by coordinates, `web/src/lib/maps.ts`); the way back opens on the railway site of the start's country (`web/src/lib/bahn.ts`): bahn.de and ÖBB Scotty with the trip filled in; SNCB and Vivi cannot be filled from a link (Cloudflare check / a form with a token, checked 08.12.2026) - their planner opens empty, with bahn.de filled in next to it |
| Прогрес | level and title, XP to the next level, towns, quests, the visited towns on a map, 6 badges; "Увійти" (signed out) or the account and its sync state (signed in) |
| Прогрес → "Мій профіль" | optional: country (Germany / Austria), study city, study period; without it everything is for Germany. The search starts from the city, the empty map opens there, the search note and transport follow the country (Austria - every train and coach); the hint "Застосунок налаштовано для Німеччини…" on the search and "30 днів" screens until it is filled. Kept with the progress (follows the account; the later change wins) |
| Подорож Європою (`/europe`, tab "Європа") | the trip form, then the budget and the days with journeys, tickets, places to sleep and to see ([trip.md](trip.md#in-the-app)); a day's places in the order of a walk from the town centre, the way to each next one, "Мапа дня" with the places numbered and the walk drawn (`DayWalk`, D14f); each place "✕ Прибрати" (the day gets shorter) and "⇄ Замінити" (the best spare place takes its spot), "Можна додати:" the city's places on no day (D14g, `web/src/lib/days.ts`, kept with the trip's choices) |
| Перші 30 днів (`/start`, tab "30 днів") | the profile form, then the settling-in steps in order: tick, kind chip, due date or overdue, source, "Спершу: …" ([settling.md](settling.md#in-the-app)) |
| Акаунт (`/account`, from Прогрес) | signed out: Вхід / Реєстрація, "Не пам'ятаєш пароль?" (email + recovery code + new password), Google when configured; after sign-up or recovery the recovery code, once ("Далі" only after "Код збережено"); signed in: the sync state, Вийти, Вийти на всіх пристроях, password, a new recovery code, deleting the account |

Clean URLs (History API): `/`, `/results?from=Fulda&date=…`, `/quest/<town>?…`, `/progress`, `/account`, `/start` - back works, a reload
keeps the screen, a link can be shared; Next.js answers every screen path with the app. Old `/#/…` links are moved to
the clean URL on load.
Progress lives in this browser (localStorage); signed in, also in the account ([accounts.md](accounts.md#in-the-browser)).
On load it is checked field by field
(`cleanProgress` in `web/src/lib/progress.ts`): a broken quest record (edited by hand, cut off, an old format) is
dropped, the rest is kept. When the browser does not store anything (private mode, blocked or full storage), the
Квест and Прогрес screens say that the progress ends with the tab. If a screen still crashes, an error screen
(`ErrorBoundary`) offers "Оновити сторінку" and "Почати прогрес заново" (clears the stored progress).

**Languages (diploma):** Ukrainian and English - `web/src/i18n/locales/{uk,en}.json`, the switch "Українська /
English" in the footer of every screen; the choice is kept in this browser (`wb.lang`), Ukrainian for anyone new.
Dates and numbers follow it (`appLocale()` in `web/src/lib/time.ts`: uk-UA / en-GB), `<html lang>` too. The page titles
and link previews the server renders stay Ukrainian; the tab title switches with the app. Checked by
`src/i18n/locales.test.ts` (the same texts, placeholders and plural forms in both, no Cyrillic in English) and
`e2e/english.spec.ts` (every screen in English, not one Ukrainian word on the page or in its labels).

**Levels:** level n starts at 25·n·(n−1) XP (0, 50, 150, 300, 500, 750 …) - the first quest (≈ 90 XP) brings
level 2. Titles: Новачок, Пасажир, Мандрівник, Дослідник, Слідопит, Легенда D-Ticket.
**Badges:** Перший потяг (a first step), Замки й мури (a historic or architecture place), Під дощем (a step on a
rainy day), Рання пташка (departure before 07:00), Квест пройдено (all steps of one quest), 10 міст, На природі (a
step at a nature place), П'ять квестів (five quests to the end), Три вихідні поспіль (trips in three Monday-to-Sunday
weeks in a row), Прописка є (the registration ticked in "the first 30 days"). Whether a quest day is rainy or
early is fixed by its first tick: a newer forecast or the same quest opened with another departure time does not give
or take away Під дощем / Рання пташка. A tick that brings a badge says so by the XP counter ("🏅 Новий значок: …").
**Gadgets:** one per level, worn by Вандер on every screen and in every mood - Компас (level 2), Екран на кепці (3),
Реактивні черевики (4), Дрон-розвідник (5), Плащ Легенди (6). The level-up dialog names the new one; the progress
screen shows all five, the ones still ahead with their level.
Badges and gadgets are never stored: both are worked out from the stored progress (`earnedBadges`, `gadgetsAt` in
`web/src/lib/progress.ts`), so an undone step takes them back and two devices cannot disagree.

**Map:** OpenStreetMap tiles, toned down a little to the palette; attribution in the map corner and in the footer.
Where pins overlap, the more important one is on top (highlighted, then start, top towns, steps…; among numbered
pins the smaller number). After every zoom or move a label that would cover a more important pin or label is
hidden and comes back when there is room; the name stays on the pin (title, alt).
Leaflet loads in its own chunk when a screen with a map opens. **Fonts** are served by the app itself
(`@fontsource-variable`), not from Google: no third-party request on page load.

## Tokens

| Token | Value | Use |
| ----- | ----- | --- |
| `color/bg` | `#FFF6E5` | page background |
| `color/surface` | `#FFFFFF` | cards, inputs |
| `color/surface-alt` | `#FCEBD0` | neutral chips, tracks |
| `color/ink` | `#1B2A41` | text, outlines |
| `color/ink-muted` | `#5B6577` | secondary text |
| `color/primary` | `#127C7A` | main actions, scores |
| `color/primary-soft` | `#D5EEEC` | map, done steps |
| `color/on-primary` | `#FFFFFF` | text on primary |
| `color/accent` | `#F2994A` | XP, selected chips, top 3 pins |
| `color/sun` | `#F2C94C` | rank badges, earned badges |
| `color/danger` | `#D9534F` | errors |
| `color/success` | `#3BA776` | done |
| `color/line` | `#E9DCC4` | borders |
| `space/*` | 4, 8, 12, 16, 24, 32 | gaps, paddings |
| `radius/*` | sm 8, md 16, lg 24, pill 999 | corners |

Fonts (Google Fonts, both with Cyrillic): **Unbounded** for headings (Display 28/34 Bold, H1 22/28 SemiBold,
H2 17/22 Medium), **Manrope** for text (Body 15/22, Body Bold, Caption 13/18 Medium, Label 12/16 ExtraBold +6 %).

## Вандер - the companion

An original character: a little traveller with a cap and goggles, an orange bomber jacket with a ticket badge, a
backpack with an antenna lamp and a retro wrist gadget that turns with his forearm. Retro-futuristic in spirit,
but his own design.

| Mood | Who chooses | When | What he does |
| ---- | ----------- | ---- | ------------ |
| `happy` | AI (`character.mood`) | a good plan | smiles |
| `excited` | AI | a great plan | waves, gadget glows, sparkles |
| `thoughtful` | AI | a close call between towns | hand on chin, thought bubbles |
| `worried` | AI | bad weather, long trip | worried brows, sweat drop |
| `sleepy` | app | departure before 07:00 | yawns, coffee, Zzz |
| `rainy` | app | rain ≥ 60 % | umbrella turned inside out |
| `cold` | app | max ≤ 3 °C | scarf, red nose, chattering teeth |
| `hungry` | app | the lunch step of a quest | giant pretzel, drool |
| `lost` | app | nothing found / an error | map upside down, question marks |
| `waiting` | app | the towns or the AI are loading | stares at the gadget showing `--:--` |
| `celebrating` | app | a new level | both arms up, confetti |

The app picks in this order: celebrating → lost → waiting → hungry → cold → rainy → sleepy → the AI's mood → happy
(`web/src/lib/mood.ts`). Each mood has its own funny lines (`wander.lines.*` in `uk.json`); the AI's own line is
shown when its mood wins.
