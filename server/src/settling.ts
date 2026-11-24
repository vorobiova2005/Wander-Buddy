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
export function settlingPlan(profile: SettlingProfile, catalog: StepDefinition[] = STEPS): PlannedStep[] {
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
