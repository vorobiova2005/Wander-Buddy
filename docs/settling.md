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

## Austria (D12c)

The country comes from the student's profile (`country=AT` to the API; Germany without it, as before) and picks the
catalog: `STEPS_BY_COUNTRY` in `server/src/settling.ts`. The same graph, sort and pulled deadlines; ids start with
`at-` where the step differs (texts by id in the web app), the shared ones keep theirs. Checked 02.12.2026:

| Step | Needs | Due | Kind | Source |
| --- | --- | --- | --- | --- |
| `at-sim-card` | - | arrival + 2 | advice | (the provider records the ID before activation, § 166 TKG 2021) |
| `at-meldezettel-signature` | - | arrival + 2 | advice | [oesterreich.gv.at](https://www.oesterreich.gv.at/themen/persoenliche_dokumente_und_bestaetigungen/an__abmeldung_des_wohnsitzes/Seite.1180200.html) - "Der Unterkunftgeber hat den Meldezettel zu unterschreiben" |
| `at-meldezettel` | signature | arrival + **3** | law | [§ 3 (1) MeldeG](https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10005799&Paragraf=3) - "innerhalb von drei Tagen" |
| `at-health-insurance` | - | arrival + 3 | advice | [EHIC / ÖGK self-insurance](https://www.oesterreich.gv.at/themen/bildung_und_ausbildung/hochschulen/universitaet/1/2/Seite.160221.html) |
| `at-enrollment` | insurance | semester start | advice | [oesterreich.gv.at](https://www.oesterreich.gv.at/themen/bildung_und_ausbildung/hochschulen/universitaet/Seite.160400.html) |
| `at-oeh-fee` | enrollment | semester start + 30 (31 Oct / 31 Mar) | law | [§ 62 UG](https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20002128&Paragraf=62) - unpaid, the enrollment is not valid |
| `student-card`, `course-registration`, `library-card` | as in Germany (the card after the fee) | | advice | |
| `learning-agreement` (Erasmus) | courses | semester start + 35 | programme | [Erasmus+ KA131](https://erasmus-plus.ec.europa.eu/resources-and-tools/mobility-and-learning-agreements/learning-agreements/studies-agreement-guidelines-ka131) |
| `at-bank-account` | Meldezettel | arrival + 21 | advice | |
| `at-orf-fee` | Meldezettel | arrival + 30 | advice | [§ 3 ORF-Beitrags-Gesetz](https://ris.bka.gv.at/eli/bgbl/i/2023/112/P3/NOR40271872) - one per address, 15.30 €/month |
| `at-registration-certificate` (EU) | Meldezettel, insurance | arrival + 120 (4 months) | law | [§ 53 (1) NAG](https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20004242&Paragraf=53) |
| `at-residence-permit-extension` (non-EU) | Meldezettel, enrollment | permit's end | law | [§ 24 (1) NAG](https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20004242&Paragraf=24) - at the earliest 3 months before |

Left out, not confirmed by an official page on 02.12.2026: a semester ticket (Vienna changed its rules in 2026),
dorms and the ORF fee, the tuition waiver for exchange students (§ 92 UG). The first residence permit is applied for
before entry ("an keine Fristen gebunden") - not a step after arrival.

## Latvia (D12d)

`country=LV` (+ `studyEnd`, the profile's last day of studies). Checked 02.12.2026:

| Step | Needs | Due | Kind | Who | Source |
| --- | --- | --- | --- | --- | --- |
| `lv-sim-card` | - | arrival + 2 | advice | all | prepaid without ID now; registration from 01.09.2027 ([LV 2026/213.7](https://www.vestnesis.lv/op/2026/213.7)) |
| `lv-health-insurance` | - | arrival + 3 | advice | all | [EHIC](https://www.vmnvd.gov.lv/en/use-ehic-latvia); non-EU - a private policy ≥ 42 600 € |
| `lv-enrollment`, `student-card`, `course-registration`, `library-card` | | semester | advice | all | |
| `learning-agreement` | courses | semester start + 35 | programme | Erasmus | Erasmus+ KA131 |
| `lv-bank-account` | - | arrival + 21 | advice | all | [Your Europe](https://europa.eu/youreurope/citizens/consumers/financial-products-and-services/bank-accounts-eu/index_en.htm) - the right to a basic account |
| `lv-eu-registration-certificate` | insurance | arrival + 89 (3 months, the shortest) | law | EU staying **over a year** (or no end given) | [MK noteikumi Nr. 675](https://likumi.lv/ta/id/235499) p. 43; p. 26.3 - a student staying up to a year is free of it |
| `lv-declare-residence` | - | arrival + 30 (a month) | law | non-EU (permit holders); EU - after the certificate, said in its text | [Dzīvesvietas deklarēšanas likums](https://likumi.lv/ta/id/64328-dzivesvietas-deklaresanas-likums) 4. p. (1), 6. p. (1) |
| `lv-xray-check` | - | arrival + 30 | advice | non-EU | [EU Immigration Portal](https://home-affairs.ec.europa.eu/policies/migration-and-asylum/eu-immigration-portal/student-latvia_en) - required, no deadline stated |
| `lv-residence-permit-renewal` | - | permit's end | advice | non-EU | [PMLP](https://www.pmlp.gov.lv/en/article/how-get-repeated-residence-permit) - while valid or 90 days after |

Facts in the step texts, with their pages (checked 02.12.2026 - the same research):
- EHIC in Latvia: necessary or emergency state-funded care on local terms ([vmnvd.gov.lv](https://www.vmnvd.gov.lv/en/use-ehic-latvia));
  non-EU students: a private policy of at least 42 600 € including repatriation ([EU Immigration Portal](https://home-affairs.ec.europa.eu/policies/migration-and-asylum/eu-immigration-portal/student-latvia_en));
- the X-ray: a radiologist's report on an X-ray or fluoroscopy done in Latvia (the same EU Immigration Portal page);
- the declaration: free online, 4.27 € in person, a lease or another contract as the legal basis
  ([PMLP](https://www.pmlp.gov.lv/en/services/declaration-or-designation-residence); the law's 3. p. (2));
  EU citizens are obliged once they hold the registration certificate (the law's 6. p. (1));
- the repeated permit: reviewed in up to 30 days plus 10 working days for the card ([PMLP](https://www.pmlp.gov.lv/en/article/how-get-repeated-residence-permit)).

Left out, not confirmed by an official page on 02.12.2026: a broadcasting fee, Riga's student transport pass, ISIC.
The typical one-semester EU Erasmus student in Riga has no registration and no declaration duty.

## Belgium (D12e)

`country=BE` (+ `studyEnd`: a stay up to three months has a different duty). Checked 02.12.2026:

| Step | Needs | Due | Kind | Who | Source |
| --- | --- | --- | --- | --- | --- |
| `be-sim-card` | - | arrival + 2 | advice | all | [BIPT](https://bipt.be/consumers/prepaid-cards) - identification of prepaid users is mandatory; unidentified - not sold or activated |
| `be-health-insurance` | - | arrival + 7 | advice | all | [CAAMI-HZIV](https://www.caami-hziv.fgov.be/en/members/health-insurance-foreign-students): EEA - a fund free with the EHIC; others - a fund (78.93 € a quarter in 2026 for a student living abroad); no deadline - our advice |
| `be-enrollment`, `student-card`, `course-registration`, `library-card` | | semester | advice | all | |
| `learning-agreement` | courses | semester start + 35 | programme | Erasmus | Erasmus+ KA131 |
| `be-bank-account` | - | arrival + 21 | advice | all | [Your Europe](https://europa.eu/youreurope/citizens/consumers/financial-products-and-services/bank-accounts-eu/index_en.htm) - the right to a basic account |
| `be-eu-registration` | admission, insurance | arrival + 89 (3 months, the shortest) | law | EU staying **over three months** (or no end given) | [ibz.be](https://ibz.be/en/node/2005) - "within three months of arriving", a fine of 200 € |
| `be-eu-short-stay-report` | - | arrival + 10 | law | EU staying up to three calendar months | [ibz.be](https://ibz.be/en/node/2005) - "within 10 days of arriving", not in a hotel |
| `be-municipality-registration` | - | arrival + 8 | law | non-EU staying over three months (D visa) | [EU Immigration Portal](https://home-affairs.ec.europa.eu/policies/migration-and-asylum/eu-immigration-portal/student-belgium_en) - "within 8 working days"; 8 calendar days are never later |
| `be-residence-permit-renewal` | - | permit's end − 30 | law | non-EU, **only with the card's end given** (no guessed legal date) | [DOFI](https://dofi.ibz.be/en/themes/faq/extending-visa-or-residence-permit) - "between the 60th and 30th day before the expiry date" (Royal Decree of 8.10.1981, art. 32 § 1) |

Facts in the step texts, with their pages (checked 02.12.2026 - the same research):
- the EU registration: passport, enrolment certificate, proof of insurance, a statement on the means; an Annex 19,
  then the registration certificate and an E card ([ibz.be](https://ibz.be/en/node/2005));
- the A card: issued by the municipality, "up to one academic year + one month"; the renewal can be refused for
  too few credits (45 a year for a bachelor) ([EU Immigration Portal](https://home-affairs.ec.europa.eu/policies/migration-and-asylum/eu-immigration-portal/student-belgium_en));
- the renewal: the EU Immigration Portal says "at the latest 15 days before"; the DOFI FAQ, citing the Royal Decree
  as amended on 12.12.2023, says 60-30 days - the app keeps the stricter, later-dated rule.

Left out, not confirmed by an official page on 02.12.2026: a declaration of arrival for short stays of non-EU
students (the Entry-Exit System changes it), the Flemish care premium (only over 25), student transport passes.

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

## The week plan - by the AI, checked against the graph

"План на тиждень" (asked on a tap): the AI lays the open steps out over the next seven days with a tip per day and a
line of Вандер (`server/src/settling-week.ts`). As with the trip verdict ([ai-verdict.md](ai-verdict.md)) its answer is
**checked before anyone sees it** (`checkWeek`):

| Rule | Problem text |
| --- | --- |
| JSON and the schema (`WeekSchema`: ≤ 7 days, ≤ 3 steps a day, a tip, a line) | `the answer is not JSON`, `days.0.steps: …` |
| only open steps, each once | `unknown step id`, `already done`, `planned twice` |
| a step after every step it needs (an earlier day, or earlier the same day) | `planned before "x", which it needs`, `neither done nor planned` |
| no step after its deadline | `after its deadline` |
| every step due this week is planned - an overdue one too | `due by … but is not planned` |
| only real days of the window, in order (`2026-11-31` is between 28.11 and 04.12 as text - and no day) | `not a day of this week`, `in order` |
| Ukrainian (no ё, ы, э, ъ) | `not Ukrainian` |

**The window** is today … today + 6, but never before the moving-in day: steps are not planned while the student is
still at home; moving in after this week → `not_yet`, nothing is asked.

**Is any valid week possible?** Each step gets a deadline inside the window (its due day; an overdue one - this
week; one due later - none) pulled back along its needs. Then *earliest deadline first* with three places a day is
exact (one day per step, a need may come earlier the same day, a need is never due after its step). When even that
fails - a late start, more overdue than three a day can hold - the AI is **not asked** (`infeasible`): no answer could
pass, and its "failure" would distort the research numbers. The screen says what fits and that the rest is next week.

A wrong answer is sent back once with its problems; a second wrong one, no AI, or too many calls → **our plan**
(`rulesWeek`): day by day the overdue first, then by deadline, then what is due later while there is room - but a step
is taken only if every deadline after it can still be kept, so the overdue never push out a step due today. Two a day,
three only when the deadlines need it. A test walks ~5 000 states (profiles × semesters × visas × days × steps done):
wherever a valid week exists, `checkWeek` accepts ours.
An empty day is a day of rest: allowed, not shown. Each ask is logged in the AI research log with `kind: "week"`
(`npm run stats -w server -- 7 week`, reasons `unknown_step`, `needs_order`, `deadline`, `missing_step`, `bad_day` …);
the trip-verdict numbers stay separate. Answers are cached 6 h per
(today, profile, steps done); a plan by the rules - 2 min. At most 10 AI calls a minute for week plans.

**First real answers (24.11.2026, `openai/gpt-oss-120b`, Docker):** with "at least one step a day" in the schema,
2 of 3 asks failed twice - the model leaves a day of rest. The rule was ours, not the student's: dropped; then 5 of 5
asks accepted at the first try, 1.5-2.4 s each.

The week plan is written in the app's language too (`&lang=en`), checked the same way as the verdict (no Cyrillic in
English; no ё, ы, э, ъ in Ukrainian).

## API

`GET /api/settling/plan?arrival=YYYY-MM-DD&semesterStart=YYYY-MM-DD&citizenship=eu|non_eu&erasmus=true[&visaEnd=YYYY-MM-DD]`
→ `{ ok, steps: [{ id, needs, due, kind, pulled, ownDue, source? }] }` in order; a malformed date or citizenship → 400.

`GET /api/settling/week?<the same profile>&done=id,id` → `{ ok, week: { days: [{ date, steps, tip }], line }, by: "ai" | "rules", ai: { status, problems } }`.
