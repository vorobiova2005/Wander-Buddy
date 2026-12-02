/**
 * "The first 30 days" in Germany: the steps of settling in as a graph (a step waits for the steps it needs), put in
 * an order that respects every dependency, each with the date it is due. Pure functions; texts live in the web app
 * (uk.json, by step id) - here only ids, dependencies, deadlines and the source of each deadline.
 * Design: docs/settling.md.
 */

export type Citizenship = 'eu' | 'non_eu'

export type SettlingProfile = {
  /** The day of moving in (YYYY-MM-DD) - the clock of the registration and most advice. */
  arrival: string
  /** The first day of lectures (YYYY-MM-DD) - the clock of course registration and the learning agreement. */
  semesterStart: string
  citizenship: Citizenship
  /** Last day of the entry visa (YYYY-MM-DD), non-EU only; unknown → 90 days after arrival. */
  visaEnd?: string
  erasmus: boolean
  /** Where (D12): Germany when absent, as before. */
  country?: SettlingCountry
  /** The last day of studies (YYYY-MM-DD) from the student's profile - Latvia's registration depends on it. */
  studyEnd?: string
}

/**
 * Why a date: `law` - a legal deadline; `programme` - a rule of the exchange programme; `advice` - when it is best done
 * (other steps wait for it), not an obligation.
 */
export type DeadlineKind = 'law' | 'programme' | 'advice'

type Clock = 'arrival' | 'semesterStart' | 'visaEnd'

export type StepDefinition = {
  id: string
  needs: string[]
  due: { from: Clock; days: number; kind: DeadlineKind }
  /** Who the step is for; absent - everyone. */
  only?: (p: SettlingProfile) => boolean
  /** Where the deadline comes from (checked 24.11.2026). */
  source?: string
}

export const STEPS: StepDefinition[] = [
  { id: 'sim-card', needs: [], due: { from: 'arrival', days: 2, kind: 'advice' } },
  {
    id: 'landlord-confirmation',
    needs: [],
    due: { from: 'arrival', days: 7, kind: 'advice' },
    // § 19 BMG: the landlord confirms the moving-in within the registration's deadline.
    source: 'https://www.gesetze-im-internet.de/bmg/__19.html',
  },
  {
    id: 'registration',
    needs: ['landlord-confirmation'],
    due: { from: 'arrival', days: 14, kind: 'law' },
    // § 17 (1) BMG: within two weeks after moving in.
    source: 'https://www.gesetze-im-internet.de/bmg/__17.html',
  },
  { id: 'health-insurance', needs: [], due: { from: 'arrival', days: 3, kind: 'advice' } },
  { id: 'enrollment', needs: ['health-insurance'], due: { from: 'semesterStart', days: 0, kind: 'advice' } },
  { id: 'student-card', needs: ['enrollment'], due: { from: 'semesterStart', days: 7, kind: 'advice' } },
  { id: 'semester-ticket', needs: ['enrollment'], due: { from: 'semesterStart', days: 7, kind: 'advice' } },
  { id: 'course-registration', needs: ['enrollment'], due: { from: 'semesterStart', days: 14, kind: 'advice' } },
  {
    id: 'learning-agreement',
    needs: ['course-registration'],
    due: { from: 'semesterStart', days: 35, kind: 'programme' },
    only: (p) => p.erasmus,
    // Erasmus+ Learning Agreement guidelines: changes requested within five weeks after the start of the semester.
    source: 'https://www.uni-goettingen.de/de/document/download/64fc6db4261749f134ad077774659f65.pdf/Guidelines%20Learning%20Agreement%20studies%20(KA103%20KA107%20EN%202020).pdf',
  },
  { id: 'bank-account', needs: ['registration'], due: { from: 'arrival', days: 21, kind: 'advice' } },
  {
    id: 'broadcasting-fee',
    needs: ['registration'],
    due: { from: 'arrival', days: 30, kind: 'advice' },
    // The law says "without delay" (no number of days); 30 days is our advice.
    source: 'https://www.rundfunkbeitrag.de/students',
  },
  { id: 'library-card', needs: ['student-card'], due: { from: 'semesterStart', days: 21, kind: 'advice' } },
  {
    id: 'residence-permit',
    needs: ['registration', 'enrollment', 'health-insurance'],
    due: { from: 'visaEnd', days: 0, kind: 'law' },
    only: (p) => p.citizenship === 'non_eu',
    // Applied for at the foreigners' office before the entry visa ends (§ 81 AufenthG).
    source: 'https://www.gesetze-im-internet.de/aufenthg_2004/__81.html',
  },
]


/**
 * Austria (D12c, the owner's decision 02.12.2026). Every deadline from an official page or a law, checked 02.12.2026
 * (docs/settling.md "Austria"); steps without a law - our advice. Ids start with "at-" where the step differs from
 * Germany's (texts by id in the web app); the shared ones (courses, learning agreement, cards) keep their ids.
 * Not here, as not confirmed by an official source: a semester ticket (Vienna's rules changed in 2026).
 */
export const STEPS_AT: StepDefinition[] = [
  { id: 'at-sim-card', needs: [], due: { from: 'arrival', days: 2, kind: 'advice' } },
  {
    id: 'at-meldezettel-signature',
    needs: [],
    due: { from: 'arrival', days: 2, kind: 'advice' },
    // "Der Unterkunftgeber hat den Meldezettel zu unterschreiben" - within the registration's 3 days.
    source: 'https://www.oesterreich.gv.at/themen/persoenliche_dokumente_und_bestaetigungen/an__abmeldung_des_wohnsitzes/Seite.1180200.html',
  },
  {
    id: 'at-meldezettel',
    needs: ['at-meldezettel-signature'],
    due: { from: 'arrival', days: 3, kind: 'law' },
    // § 3 (1) MeldeG: "innerhalb von drei Tagen danach bei der Meldebehörde anzumelden".
    source: 'https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10005799&Paragraf=3',
  },
  {
    id: 'at-health-insurance',
    needs: [],
    due: { from: 'arrival', days: 3, kind: 'advice' },
    // EU/EEA/CH: the EHIC; otherwise the ÖGK student self-insurance.
    source: 'https://www.oesterreich.gv.at/themen/bildung_und_ausbildung/hochschulen/universitaet/1/2/Seite.160221.html',
  },
  {
    id: 'at-enrollment',
    needs: ['at-health-insurance'],
    due: { from: 'semesterStart', days: 0, kind: 'advice' },
    source: 'https://www.oesterreich.gv.at/themen/bildung_und_ausbildung/hochschulen/universitaet/Seite.160400.html',
  },
  {
    id: 'at-oeh-fee',
    needs: ['at-enrollment'],
    // § 62 UG: the latest day is 31 October (winter) / 31 March (summer) - a month after the semester's start
    // (1 October / 1 March); a university may ask earlier. Until it is paid the enrollment is not valid.
    due: { from: 'semesterStart', days: 30, kind: 'law' },
    source: 'https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20002128&Paragraf=62',
  },
  { id: 'student-card', needs: ['at-oeh-fee'], due: { from: 'semesterStart', days: 7, kind: 'advice' } },
  { id: 'course-registration', needs: ['at-enrollment'], due: { from: 'semesterStart', days: 14, kind: 'advice' } },
  {
    id: 'learning-agreement',
    needs: ['course-registration'],
    due: { from: 'semesterStart', days: 35, kind: 'programme' },
    only: (p) => p.erasmus,
    // Erasmus+ KA131: changes requested "within five weeks after the start of each semester".
    source: 'https://erasmus-plus.ec.europa.eu/resources-and-tools/mobility-and-learning-agreements/learning-agreements/studies-agreement-guidelines-ka131',
  },
  { id: 'at-bank-account', needs: ['at-meldezettel'], due: { from: 'arrival', days: 21, kind: 'advice' } },
  {
    id: 'at-orf-fee',
    needs: ['at-meldezettel'],
    // § 3 ORF-Beitrags-Gesetz: one fee per address (the flat pays once), charged from the month after a main
    // residence is registered; the data comes from the register by itself - the step is to agree who pays.
    due: { from: 'arrival', days: 30, kind: 'advice' },
    source: 'https://ris.bka.gv.at/eli/bgbl/i/2023/112/P3/NOR40271872',
  },
  { id: 'library-card', needs: ['student-card'], due: { from: 'semesterStart', days: 21, kind: 'advice' } },
  {
    id: 'at-registration-certificate',
    needs: ['at-meldezettel', 'at-health-insurance'],
    // § 53 (1) NAG: "binnen vier Monaten ab Einreise" (stays over three months) - 120 days, never later than that.
    due: { from: 'arrival', days: 120, kind: 'law' },
    only: (p) => p.citizenship === 'eu',
    source: 'https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20004242&Paragraf=53',
  },
  {
    id: 'at-residence-permit-extension',
    needs: ['at-meldezettel', 'at-enrollment'],
    // § 24 (1) NAG: before the permit ends, at the earliest three months before (the first one is applied for
    // before entry - not a step here); "visaEnd" is the permit's last day.
    due: { from: 'visaEnd', days: 0, kind: 'law' },
    only: (p) => p.citizenship === 'non_eu',
    source: 'https://www.ris.bka.gv.at/NormDokument.wxe?Abfrage=Bundesnormen&Gesetzesnummer=20004242&Paragraf=24',
  },
]


/** An EU student staying at most a year is free of Latvia's registration (MK noteikumi Nr. 675, p. 26.3). Unknown end: shown. */
const staysOverAYear = (p: SettlingProfile) => !p.studyEnd || Date.parse(p.studyEnd) - Date.parse(p.arrival) > 365 * 86_400_000

/**
 * Latvia (D12d, the owner's decision 02.12.2026: students of her college are there on Erasmus). Deadlines from
 * likumi.lv, PMLP and EU pages, checked 02.12.2026 (docs/settling.md "Latvia"). Not here, as not confirmed by an
 * official page: a broadcasting fee, a student public-transport pass of Riga, ISIC.
 */
export const STEPS_LV: StepDefinition[] = [
  {
    id: 'lv-sim-card',
    needs: [],
    due: { from: 'arrival', days: 2, kind: 'advice' },
    // No ID registration of prepaid cards yet; required from 01.09.2027 (Elektronisko sakaru likums amendments).
    source: 'https://www.vestnesis.lv/op/2026/213.7',
  },
  {
    id: 'lv-health-insurance',
    needs: [],
    due: { from: 'arrival', days: 3, kind: 'advice' },
    source: 'https://www.vmnvd.gov.lv/en/use-ehic-latvia',
  },
  { id: 'lv-enrollment', needs: ['lv-health-insurance'], due: { from: 'semesterStart', days: 0, kind: 'advice' } },
  { id: 'student-card', needs: ['lv-enrollment'], due: { from: 'semesterStart', days: 7, kind: 'advice' } },
  { id: 'course-registration', needs: ['lv-enrollment'], due: { from: 'semesterStart', days: 14, kind: 'advice' } },
  {
    id: 'learning-agreement',
    needs: ['course-registration'],
    due: { from: 'semesterStart', days: 35, kind: 'programme' },
    only: (p) => p.erasmus,
    source: 'https://erasmus-plus.ec.europa.eu/resources-and-tools/mobility-and-learning-agreements/learning-agreements/studies-agreement-guidelines-ka131',
  },
  { id: 'library-card', needs: ['student-card'], due: { from: 'semesterStart', days: 21, kind: 'advice' } },
  {
    id: 'lv-bank-account',
    needs: [],
    due: { from: 'arrival', days: 21, kind: 'advice' },
    // A legal resident of an EU country has the right to a basic payment account.
    source: 'https://europa.eu/youreurope/citizens/consumers/financial-products-and-services/bank-accounts-eu/index_en.htm',
  },
  {
    id: 'lv-eu-registration-certificate',
    needs: ['lv-health-insurance'],
    // MK noteikumi Nr. 675, p. 43: "triju mēnešu laikā, skaitot no pirmās ieceļošanas dienas" - 89 days, the shortest
    // three months (February - April), so never later.
    due: { from: 'arrival', days: 89, kind: 'law' },
    only: (p) => p.citizenship === 'eu' && staysOverAYear(p),
    source: 'https://likumi.lv/ta/id/235499',
  },
  {
    id: 'lv-declare-residence',
    needs: [],
    // Dzīvesvietas deklarēšanas likums, 4. p. (1): "mēneša laikā" - for permit holders (6. p. (1)); EU citizens only
    // once they hold the registration certificate - said in that step's text.
    due: { from: 'arrival', days: 30, kind: 'law' },
    only: (p) => p.citizenship === 'non_eu',
    source: 'https://likumi.lv/ta/id/64328-dzivesvietas-deklaresanas-likums',
  },
  {
    id: 'lv-xray-check',
    needs: [],
    // Required for a residence permit for studies; no deadline stated - our advice.
    due: { from: 'arrival', days: 30, kind: 'advice' },
    only: (p) => p.citizenship === 'non_eu',
    source: 'https://home-affairs.ec.europa.eu/policies/migration-and-asylum/eu-immigration-portal/student-latvia_en',
  },
  {
    id: 'lv-residence-permit-renewal',
    needs: [],
    // PMLP: a repeated permit is asked for while the permit is valid (or within 90 days after) - best before it ends.
    due: { from: 'visaEnd', days: 0, kind: 'advice' },
    only: (p) => p.citizenship === 'non_eu',
    source: 'https://www.pmlp.gov.lv/en/article/how-get-repeated-residence-permit',
  },
]

/** Belgium's line between a short and a long stay (ibz.be): more than three calendar months. Unknown end: a long stay. */
const staysOverThreeMonths = (p: SettlingProfile) => {
  if (!p.studyEnd) return true
  const limit = new Date(`${p.arrival}T12:00:00Z`)
  limit.setUTCMonth(limit.getUTCMonth() + 3)
  return Date.parse(`${p.studyEnd}T12:00:00Z`) > limit.getTime()
}

/**
 * Belgium (D12e, the owner's decision 02.12.2026: students of her college go there on Erasmus). Deadlines from
 * ibz.be (the Immigration Office's register rules), the EU Immigration Portal, DOFI, CAAMI-HZIV and BIPT, checked
 * 02.12.2026 (docs/settling.md "Belgium").
 */
export const STEPS_BE: StepDefinition[] = [
  {
    id: 'be-sim-card',
    needs: [],
    due: { from: 'arrival', days: 2, kind: 'advice' },
    // BIPT: identifying a prepaid card's user is mandatory - without it the card is not sold or activated (shop or online).
    source: 'https://bipt.be/consumers/prepaid-cards',
  },
  {
    id: 'be-health-insurance',
    needs: [],
    // CAAMI-HZIV: EEA students join a fund free with the EHIC; others as a student or a resident - no deadline, our advice.
    due: { from: 'arrival', days: 7, kind: 'advice' },
    source: 'https://www.caami-hziv.fgov.be/en/members/health-insurance-foreign-students',
  },
  { id: 'be-enrollment', needs: [], due: { from: 'semesterStart', days: 0, kind: 'advice' } },
  { id: 'student-card', needs: ['be-enrollment'], due: { from: 'semesterStart', days: 7, kind: 'advice' } },
  { id: 'course-registration', needs: ['be-enrollment'], due: { from: 'semesterStart', days: 14, kind: 'advice' } },
  {
    id: 'learning-agreement',
    needs: ['course-registration'],
    due: { from: 'semesterStart', days: 35, kind: 'programme' },
    only: (p) => p.erasmus,
    source: 'https://erasmus-plus.ec.europa.eu/resources-and-tools/mobility-and-learning-agreements/learning-agreements/studies-agreement-guidelines-ka131',
  },
  { id: 'library-card', needs: ['student-card'], due: { from: 'semesterStart', days: 21, kind: 'advice' } },
  {
    id: 'be-bank-account',
    needs: [],
    due: { from: 'arrival', days: 21, kind: 'advice' },
    source: 'https://europa.eu/youreurope/citizens/consumers/financial-products-and-services/bank-accounts-eu/index_en.htm',
  },
  {
    id: 'be-eu-registration',
    // the enrolment certificate and the proof of insurance are asked for (ibz.be)
    needs: ['be-enrollment', 'be-health-insurance'],
    // ibz.be: "within three months of arriving in Belgium" (a stay over three months; a fine of 200 € otherwise) -
    // 89 days, the shortest three months (February - April), so never later.
    due: { from: 'arrival', days: 89, kind: 'law' },
    only: (p) => p.citizenship === 'eu' && staysOverThreeMonths(p),
    source: 'https://ibz.be/en/node/2005',
  },
  {
    id: 'be-eu-short-stay-report',
    needs: [],
    // ibz.be: a stay up to three months - report to the municipality "within 10 days of arriving" (not in a hotel).
    due: { from: 'arrival', days: 10, kind: 'law' },
    only: (p) => p.citizenship === 'eu' && !staysOverThreeMonths(p),
    source: 'https://ibz.be/en/node/2005',
  },
  {
    id: 'be-municipality-registration',
    needs: [],
    // EU Immigration Portal: "register at the municipality of your place of residence within 8 working days" - 8
    // calendar days are never later than that.
    due: { from: 'arrival', days: 8, kind: 'law' },
    // a D visa - a stay over three months
    only: (p) => p.citizenship === 'non_eu' && staysOverThreeMonths(p),
    source: 'https://home-affairs.ec.europa.eu/policies/migration-and-asylum/eu-immigration-portal/student-belgium_en',
  },
  {
    id: 'be-residence-permit-renewal',
    needs: [],
    // DOFI (Royal Decree of 8.10.1981, art. 32 § 1): "between the 60th and 30th day before the expiry date".
    due: { from: 'visaEnd', days: -30, kind: 'law' },
    // only with the card's end given: the A card is not the D visa, a guessed end would be a made-up legal date
    only: (p) => p.citizenship === 'non_eu' && p.visaEnd !== undefined && staysOverThreeMonths(p),
    source: 'https://dofi.ibz.be/en/themes/faq/extending-visa-or-residence-permit',
  },
]

/** The countries "the first 30 days" know (D12): Germany, as before, Austria, Latvia and Belgium. */
export type SettlingCountry = 'DE' | 'AT' | 'LV' | 'BE'
export const SETTLING_COUNTRIES: SettlingCountry[] = ['DE', 'AT', 'LV', 'BE']
export const STEPS_BY_COUNTRY: Record<SettlingCountry, StepDefinition[]> = { DE: STEPS, AT: STEPS_AT, LV: STEPS_LV, BE: STEPS_BE }
/** Every step id of every country - what a "done" list may hold. */
export const ALL_STEP_IDS = new Set([...STEPS, ...STEPS_AT, ...STEPS_LV, ...STEPS_BE].map((s) => s.id))

// ---- dates ------------------------------------------------------------------------------------------

const DAY = 86_400_000
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10)

function clockDate(p: SettlingProfile, clock: Clock): string {
  if (clock === 'arrival') return p.arrival
  if (clock === 'semesterStart') return p.semesterStart
  return p.visaEnd ?? addDays(p.arrival, 90)
}

// ---- the graph --------------------------------------------------------------------------------------

export class CycleError extends Error {
  constructor(readonly cycle: string[]) {
    super(`The steps depend on each other in a circle: ${cycle.join(' → ')}`)
    this.name = 'CycleError'
  }
}

/** One step of the plan. `due` - its own deadline, or earlier when a later step that needs it is due sooner. */
export type PlannedStep = {
  id: string
  needs: string[]
  due: string
  kind: DeadlineKind
  /** True when `due` was moved earlier by a step that needs this one (its own date is `ownDue`). */
  pulled: boolean
  ownDue: string
  source?: string
}

/** A dependency on a step that is not in the plan (filtered out for this profile, or a typo) - a broken catalog. */
export class MissingStepError extends Error {
  constructor(
    readonly step: string,
    readonly missing: string,
  ) {
    super(`Step "${step}" needs "${missing}", which is not in the plan`)
    this.name = 'MissingStepError'
  }
}

/**
 * Kahn's topological sort. Among the steps whose needs are all placed, the one due first goes next (ties - by the
 * catalog's order), so the order is both valid and urgent-first, and the same input always gives the same order.
 * A circle of dependencies is reported with the steps in it. O((V + E) · V) - a dozen steps, no heap needed.
 */
export function topologicalOrder<T extends { id: string; needs: string[] }>(steps: T[], urgency: (s: T) => string = () => ''): T[] {
  const byId = new Map(steps.map((s) => [s.id, s]))
  const waiting = new Map<string, number>()
  const unlocks = new Map<string, string[]>()
  for (const s of steps) {
    waiting.set(s.id, s.needs.length)
    for (const n of s.needs) {
      if (!byId.has(n)) throw new MissingStepError(s.id, n)
      unlocks.set(n, [...(unlocks.get(n) ?? []), s.id])
    }
  }
  const index = new Map(steps.map((s, i) => [s.id, i]))
  const ready = steps.filter((s) => s.needs.length === 0)
  const order: T[] = []
  while (ready.length > 0) {
    ready.sort((a, b) => urgency(a).localeCompare(urgency(b)) || index.get(a.id)! - index.get(b.id)!)
    const next = ready.shift()!
    order.push(next)
    for (const id of unlocks.get(next.id) ?? []) {
      const left = waiting.get(id)! - 1
      waiting.set(id, left)
      if (left === 0) ready.push(byId.get(id)!)
    }
  }
  if (order.length < steps.length) throw new CycleError(findCycle(steps.filter((s) => !order.includes(s))))
  return order
}

/** A circle among steps none of which could be placed: walk the needs until a step repeats. */
function findCycle<T extends { id: string; needs: string[] }>(stuck: T[]): string[] {
  const byId = new Map(stuck.map((s) => [s.id, s]))
  const path: string[] = []
  let at: T | undefined = stuck[0]
  while (at && !path.includes(at.id)) {
    path.push(at.id)
    at = at.needs.map((n) => byId.get(n)).find(Boolean)
  }
  return at ? [...path.slice(path.indexOf(at.id)), at.id].reverse() : path
}

/**
 * The plan for a profile: the steps that apply, each with its due date, in an order that respects every dependency.
 * A step is never due after a step that needs it: the deadlines are pulled back along the graph (latest finish,
 * walking the order backwards) - the registration due on day 14 pulls the landlord's confirmation to day 14 at most.
 */
export function settlingPlan(profile: SettlingProfile, catalog: StepDefinition[] = STEPS_BY_COUNTRY[profile.country ?? 'DE']): PlannedStep[] {
  const steps = catalog.filter((s) => !s.only || s.only(profile))
  const own = new Map(steps.map((s) => [s.id, addDays(clockDate(profile, s.due.from), s.due.days)]))
  // First an order by dependencies alone, to pull the deadlines back along it.
  const due = new Map(own)
  for (const s of topologicalOrder(steps).reverse()) {
    for (const n of s.needs) if (due.get(s.id)! < due.get(n)!) due.set(n, due.get(s.id)!)
  }
  return topologicalOrder(steps, (s) => due.get(s.id)!).map((s) => ({
    id: s.id,
    needs: s.needs,
    due: due.get(s.id)!,
    kind: s.due.kind,
    pulled: due.get(s.id)! < own.get(s.id)!,
    ownDue: own.get(s.id)!,
    ...(s.source ? { source: s.source } : {}),
  }))
}
