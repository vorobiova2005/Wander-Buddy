# 🧳 The first 30 days

What a student moving to Germany has to do in the first weeks, as a **graph**: a step waits for the steps it needs
(the bank wants the registration, the residence permit wants the registration, the enrollment and the insurance).
Code: `server/src/settling.ts` (pure functions, tests in `settling.test.ts`); texts by step id in the web app's
`uk.json` (`settle.steps.<id>`).

## Profile

| Field | What it changes |
| --- | --- |
| `arrival` | the clock of the registration and most advice |
| `semesterStart` | the clock of enrollment, course registration, the learning agreement |
| `citizenship` (`eu` / `non_eu`) | non-EU: the residence permit |
| `visaEnd` (non-EU) | the permit's deadline; unknown → 90 days after arrival (the usual national visa) |
| `erasmus` | the learning agreement |

## Steps

| Step | Needs | Due | Kind | Source (checked 24.11.2026) |
| --- | --- | --- | --- | --- |
| `sim-card` | - | arrival + 2 | advice | |
| `landlord-confirmation` | - | arrival + 7 | advice | [§ 19 BMG](https://www.gesetze-im-internet.de/bmg/__19.html) - the landlord confirms the moving-in |
| `registration` (Anmeldung) | landlord-confirmation | arrival + 14 | **law** | [§ 17 (1) BMG](https://www.gesetze-im-internet.de/bmg/__17.html) - within two weeks after moving in |
| `health-insurance` | - | arrival + 3 | advice | |
| `enrollment` | health-insurance | semester start | advice | |
| `student-card`, `semester-ticket` | enrollment | semester start + 7 | advice | |
| `course-registration` | enrollment | semester start + 14 | advice | |
| `learning-agreement` (Erasmus) | course-registration | semester start + 35 | **programme** | [Erasmus+ LA guidelines](https://www.uni-goettingen.de/de/document/download/64fc6db4261749f134ad077774659f65.pdf/Guidelines%20Learning%20Agreement%20studies%20(KA103%20KA107%20EN%202020).pdf) - changes within five weeks after the semester starts |
| `bank-account` | registration | arrival + 21 | advice | |
| `broadcasting-fee` (Rundfunkbeitrag) | registration | arrival + 30 | advice | [rundfunkbeitrag.de](https://www.rundfunkbeitrag.de/students) - "without delay", no number of days: 30 is our advice |
| `library-card` | student-card | semester start + 21 | advice | |
| `residence-permit` (non-EU) | registration, enrollment, health-insurance | visa end | **law** | [§ 81 (4) AufenthG](https://www.gesetze-im-internet.de/aufenthg_2004/__81.html) - applied for before the visa ends, it stays valid until the decision |

`law` is a legal deadline, `programme` a rule of the exchange programme, `advice` when a step is best done (other
steps wait for it) - the screen tells them apart. Local rules differ (a university's enrollment week, a city's
appointments): the plan is a guide, the sources are linked.

## The order - Kahn's topological sort

`topologicalOrder(steps, urgency)`: steps whose needs are all placed are "ready"; the ready step due first goes next
(ties - the catalog's order). So the order respects every dependency, puts the urgent first and is the same for the
same input. A circle (a → b → c → a) is a `CycleError` that names the steps in it; a need that is not a step is a
`MissingStepError` - both mean a broken catalog, and a test builds the plan for every kind of profile.

## Deadlines pulled back along the graph

A step must never be due after a step that needs it. Walking the order backwards, each step's due date becomes the
earliest of its own and those of the steps that need it (the latest finish of project planning). Example - a non-EU
student, arrived 20.09, semester 05.10, visa until 28.09: the residence permit is due 28.09, so the registration
(own date 04.10) and the enrollment (own date 05.10) are due 28.09 too (`pulled: true`, `ownDue` keeps their own date).

## In the app

The screen **Перші 30 днів** (`/start`, the tab "30 днів"; `web/src/screens/SettleScreen.tsx`): first the profile
(day of moving in, first lectures, EU or not, the visa's end, Erasmus+), then the plan from the server - each step
with its kind (Закон / Програма / Порада), "до сб 28.11" or "прострочено", the source of a legal deadline, why a
deadline came earlier ("від цього залежить «Дозвіл на проживання»") and what it still waits for ("Спершу: …").
A tick can be taken back. Ticks and the profile live in the progress (`settling` in `web/src/lib/progress.ts`) -
signed in, on every device: two devices are merged step by step, the later change wins (an untick too).

## API

`GET /api/settling/plan?arrival=YYYY-MM-DD&semesterStart=YYYY-MM-DD&citizenship=eu|non_eu&erasmus=true[&visaEnd=YYYY-MM-DD]`
→ `{ ok, steps: [{ id, needs, due, kind, pulled, ownDue, source? }] }` in order; a malformed date or citizenship → 400.
