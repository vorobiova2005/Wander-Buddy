import { z } from 'zod'
import type { AiStatsRecorder } from './ai-stats.js'
import { AiBadAnswerError, NOT_JSON, type AiProvider, type ChatMessage } from './ai/types.js'
import { RateLimiter, TtlCache } from './cache.js'
import { addDays, settlingPlan, type PlannedStep, type SettlingCountry, type SettlingProfile } from './settling.js'
import { wrongLanguage, type AiStatus, type Lang } from './verdict.js'

/**
 * "The first 30 days": the AI lays the open steps out over the next days. Its answer is checked against the graph
 * before anyone sees it - every step after the steps it needs, none after its deadline, nothing due this week left
 * out, at most three a day, only real days of this week - and asked again once with the problems; otherwise a plan
 * by the rules. The same pattern as the verdict (D03). Design: docs/settling.md.
 */

export const PER_DAY = 3
/** A day stays doable: our own plan puts two steps on a day, three only when a deadline needs it. */
const EASY_DAY = 2
const WEEK = 7

const text = (max: number) => z.string().trim().min(1).max(max)
export const WeekSchema = z.object({
  days: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        // An empty day is a day of rest - the model likes to leave one, and nothing is wrong with it (not shown).
        steps: z.array(z.string().min(1).max(40)).max(PER_DAY),
        /** One practical hint for the day, in Ukrainian. */
        tip: text(200),
      }),
    )
    .min(1)
    .max(WEEK),
  /** What the companion says about the week. */
  line: text(200),
})
export type WeekPlan = z.infer<typeof WeekSchema>

/**
 * `not_yet` - the student moves in after this week: nothing to plan yet. `infeasible` - not every deadline of this
 * week fits three steps a day (a late start): the AI is not asked, our plan does the overdue and the most urgent first.
 */
export type WeekStatus = AiStatus | 'not_yet' | 'infeasible'

export type WeekAnswer = {
  week: WeekPlan
  /** `ai` - the AI's plan, checked; `rules` - ours. */
  by: 'ai' | 'rules'
  ai: { status: WeekStatus; problems: string[] }
}

/** The days a plan may use: from today - or from the moving-in day, if that is later - to six days after today. */
export type WeekWindow = { first: string; last: string; days: string[] }

export function weekWindow(today: string, arrival: string): WeekWindow | null {
  const last = addDays(today, WEEK - 1)
  const first = arrival > today ? arrival : today
  if (first > last) return null
  const days: string[] = []
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d)
  return { first, last, days }
}

/** The week's steps: those not done yet, in the plan's order (needs first). */
export function openSteps(plan: PlannedStep[], done: Set<string>): PlannedStep[] {
  return plan.filter((s) => !done.has(s.id))
}

/**
 * Each open step's deadline inside the window, as a day number (0 = the first day): its own due day; an overdue one -
 * this week (the last day; "as early as possible" is a wish, not a rule); one due after the week - none (Infinity).
 * Then pulled back along the needs, as in `settlingPlan`: a step is never due after a step that needs it.
 */
export function weekDeadlines(open: PlannedStep[], done: Set<string>, win: WeekWindow): Map<string, number> {
  const index = new Map(win.days.map((d, i) => [d, i]))
  const deadline = new Map<string, number>()
  for (const s of open) deadline.set(s.id, s.due < win.first ? win.days.length - 1 : s.due > win.last ? Infinity : index.get(s.due)!)
  for (const s of [...open].reverse()) {
    for (const n of s.needs) if (!done.has(n) && deadline.has(n)) deadline.set(n, Math.min(deadline.get(n)!, deadline.get(s.id)!))
  }
  return deadline
}

/**
 * Can these steps keep their deadlines from day `day` on, `left` places free that day and `cap` a day after it?
 * Earliest deadline first is exact here: one day of work per step, a need may come earlier on the same day, and
 * a need's deadline is never later than its step's - so this order also keeps every need first.
 */
function fits(steps: { deadline: number }[], day: number, left: number, cap: number): boolean {
  for (const s of steps) {
    if (left === 0) {
      day++
      left = cap
    }
    if (day > s.deadline) return false
    left--
  }
  return true
}

const byDeadline = (order: Map<string, number>, deadline: Map<string, number>) => (a: string, b: string) =>
  deadline.get(a)! - deadline.get(b)! || order.get(a)! - order.get(b)!

/** Is any week possible that keeps every rule (three steps a day at most)? */
export function weekIsPossible(open: PlannedStep[], done: Set<string>, win: WeekWindow): boolean {
  const deadline = weekDeadlines(open, done, win)
  const order = new Map(open.map((s, i) => [s.id, i]))
  const required = open.filter((s) => deadline.get(s.id)! < Infinity).map((s) => s.id).sort(byDeadline(order, deadline))
  return fits(required.map((id) => ({ deadline: deadline.get(id)! })), 0, PER_DAY, PER_DAY)
}

/**
 * Is this week plan possible? The rules a plan must keep - the AI's and ours alike.
 */
export function checkWeek(week: WeekPlan, open: PlannedStep[], done: Set<string>, win: WeekWindow, lang: Lang = 'uk'): string[] {
  const problems: string[] = []
  const days = new Set(win.days)
  const byId = new Map(open.map((s) => [s.id, s]))
  // When each step is placed: its day and its place in the day (a need may come earlier on the same day).
  const placed = new Map<string, { date: string; index: number }>()
  let previous = ''
  for (const day of week.days) {
    // Only real days of this window: "2026-11-31" is between the 28th and 4th as text, but no day at all.
    if (!days.has(day.date)) problems.push(`day ${day.date} is not a day of this week (${win.first}..${win.last})`)
    if (day.date <= previous) problems.push(`day ${day.date}: days must be in order, each once`)
    previous = day.date
    day.steps.forEach((id, index) => {
      if (!byId.has(id)) problems.push(done.has(id) ? `step "${id}" is already done` : `unknown step id "${id}"`)
      else if (placed.has(id)) problems.push(`step "${id}" is planned twice`)
      else placed.set(id, { date: day.date, index })
    })
  }
  for (const [id, at] of placed) {
    const step = byId.get(id)!
    for (const need of step.needs) {
      if (done.has(need)) continue
      const n = placed.get(need)
      if (!n) problems.push(`step "${id}" needs "${need}", which is neither done nor planned before it`)
      else if (n.date > at.date || (n.date === at.date && n.index > at.index)) problems.push(`step "${id}" is planned before "${need}", which it needs`)
    }
    if (step.due >= win.first && at.date > step.due) problems.push(`step "${id}" is planned on ${at.date}, after its deadline ${step.due}`)
  }
  for (const s of open) {
    if (s.due <= win.last && !placed.has(s.id)) problems.push(`step "${s.id}" is due by ${s.due} but is not planned`)
  }
  problems.push(...wrongLanguage([['line', week.line], ...week.days.map((d, i): [string, string] => [`days.${i}.tip`, d.tip])], lang))
  return problems
}

/**
 * Our own week, when there is no AI answer to use. Day by day, the overdue steps first, then by deadline, then the
 * steps due later while there is room - but a step is taken only if every deadline after it can still be kept, so
 * the overdue never push out a step due today. Two a day; three only when the deadlines need it. Whenever any valid
 * week exists, this one keeps every rule of `checkWeek` (a test checks it over thousands of states).
 */
export function rulesWeek(open: PlannedStep[], done: Set<string>, win: WeekWindow): WeekPlan {
  const deadline = weekDeadlines(open, done, win)
  const order = new Map(open.map((s, i) => [s.id, i]))
  const overdue = new Set(open.filter((s) => s.due < win.first).map((s) => s.id))
  const needsOf = new Map(open.map((s) => [s.id, s.needs.filter((n) => !done.has(n))]))
  const requiredOf = (ids: string[]) => ids.filter((id) => deadline.get(id)! < Infinity).sort(byDeadline(order, deadline))
  const possibleWith = (cap: number) => fits(requiredOf([...order.keys()]).map((id) => ({ deadline: deadline.get(id)! })), 0, cap, cap)
  const cap = possibleWith(EASY_DAY) ? EASY_DAY : PER_DAY

  // Preference: overdue, then by deadline (steps due after the week last), then the plan's order.
  const preference = [...order.keys()].sort(
    (a, b) => Number(overdue.has(b)) - Number(overdue.has(a)) || byDeadline(order, deadline)(a, b),
  )
  const placed = new Set<string>()
  const days = win.days.map((date) => ({ date, steps: [] as string[] }))
  days.forEach((day, d) => {
    while (day.steps.length < cap) {
      const rest = (except: string) => requiredOf(preference.filter((id) => !placed.has(id) && id !== except))
      const pick = preference.find(
        (id) =>
          !placed.has(id) &&
          needsOf.get(id)!.every((n) => placed.has(n)) &&
          deadline.get(id)! >= d &&
          fits(rest(id).map((r) => ({ deadline: deadline.get(r)! })), d, cap - day.steps.length - 1, cap),
      )
      if (!pick) break
      day.steps.push(pick)
      placed.add(pick)
    }
  })
  // No valid week at all (a late start): the rest of the urgent steps still go in, on the days with room.
  for (const id of requiredOf(preference.filter((id) => !placed.has(id)))) {
    const from = Math.max(0, ...needsOf.get(id)!.map((n) => days.findIndex((day) => day.steps.includes(n))))
    const day = days.slice(from).find((x) => x.steps.length < PER_DAY && needsOf.get(id)!.every((n) => placed.has(n)))
    if (day) {
      day.steps.push(id)
      placed.add(id)
    }
  }
  return { days: days.filter((d) => d.steps.length > 0).map((d) => ({ ...d, tip: '' })), line: '' }
}

type Deps = {
  ai: AiProvider | null
  stats?: AiStatsRecorder
  /** Today in Europe/Berlin (injectable for tests). */
  today: () => string
  aiCallsPerMinute?: number
  aiBudgetMs?: number
  now?: () => number
}

/** The plan's ids with what the AI needs to know about them - no texts of ours, the AI writes its own tips. */
const STEP_NAMES: Record<string, string> = {
  'sim-card': 'German SIM card (prepaid needs an ID check)',
  'landlord-confirmation': 'Wohnungsgeberbestätigung from the landlord',
  registration: 'Anmeldung at the Bürgerbüro (address registration)',
  'health-insurance': 'health insurance (EHIC or a German public insurer)',
  enrollment: 'Immatrikulation at the university',
  'student-card': 'student card',
  'semester-ticket': 'activate the Deutschlandsemesterticket',
  'course-registration': 'register for courses and exams on the university portal',
  'learning-agreement': 'Erasmus+ Learning Agreement changes',
  'bank-account': 'German bank account',
  'broadcasting-fee': 'Rundfunkbeitrag (register or join the flat’s contribution number)',
  'library-card': 'library card',
  'residence-permit': 'residence permit at the Ausländerbehörde',
  // Austria (D12c)
  'at-sim-card': 'Austrian SIM card (the provider records your ID before activation)',
  'at-meldezettel-signature': 'the landlord signs the Meldezettel form',
  'at-meldezettel': 'Meldezettel - register the address at the Meldebehörde (3 days)',
  'at-health-insurance': 'health insurance (EHIC or the ÖGK student self-insurance)',
  'at-enrollment': 'admission at the university',
  'at-oeh-fee': 'pay the ÖH fee (the enrollment is valid only once it is paid)',
  'at-bank-account': 'Austrian bank account',
  'at-orf-fee': 'ORF-Beitrag (one per flat - agree who pays)',
  'at-registration-certificate': 'Anmeldebescheinigung (EU citizens, within 4 months)',
  'at-residence-permit-extension': 'extend the residence permit before it ends',
  // Latvia (D12d)
  'lv-sim-card': 'Latvian SIM card',
  'lv-health-insurance': 'health insurance (EHIC, or a private policy for non-EU students)',
  'lv-enrollment': 'admission at the university',
  'lv-bank-account': 'Latvian bank account',
  'lv-eu-registration-certificate': 'EU registration certificate at PMLP (stays over a year)',
  'lv-declare-residence': 'declare the place of residence (within a month)',
  'lv-xray-check': 'X-ray check in Latvia (for the residence permit)',
  'lv-residence-permit-renewal': 'renew the residence permit at PMLP',
  // Belgium (D12e)
  'be-sim-card': 'Belgian SIM card (a prepaid card works only after an ID check)',
  'be-health-insurance': 'health insurance (a Belgian fund: free with the EHIC, a contribution for non-EU students)',
  'be-enrollment': 'admission at the university',
  'be-bank-account': 'Belgian bank account',
  'be-eu-registration': 'register at the municipality (EU citizens, within 3 months; Annex 19)',
  'be-eu-short-stay-report': 'report the stay at the municipality (EU citizens, up to 3 months, within 10 days)',
  'be-municipality-registration': 'register at the municipality for the A card (within 8 working days)',
  'be-residence-permit-renewal': 'renew the A card at the municipality (60-30 days before it ends)',
}

export class SettlingWeekService {
  private readonly cache: TtlCache<WeekAnswer>
  private readonly aiCalls: RateLimiter

  constructor(private readonly deps: Deps) {
    this.cache = new TtlCache(6 * 3600_000, 500, () => this.now())
    this.aiCalls = new RateLimiter(deps.aiCallsPerMinute ?? 10, 60_000, () => this.now())
  }

  private now() {
    return (this.deps.now ?? Date.now)()
  }

  async week(profile: SettlingProfile, done: Set<string>, lang: Lang = 'uk'): Promise<WeekAnswer> {
    const today = this.deps.today()
    const key = JSON.stringify([today, lang, profile, [...done].sort()])
    const hit = this.cache.get(key)
    if (hit) return hit
    const open = openSteps(settlingPlan(profile), done)
    const win = weekWindow(today, profile.arrival)
    const answer = win
      ? await this.compute(open, done, win, lang, profile.country ?? 'DE')
      : { week: { days: [], line: '' }, by: 'rules' as const, ai: { status: 'not_yet' as const, problems: [] } }
    // A plan by the rules because the AI failed is kept briefly: the next ask may get the AI's.
    this.cache.set(key, answer, answer.by === 'ai' || answer.ai.status === 'not_yet' ? undefined : 2 * 60_000)
    return answer
  }

  private rules(open: PlannedStep[], done: Set<string>, win: WeekWindow, ai: WeekAnswer['ai']): WeekAnswer {
    return { week: rulesWeek(open, done, win), by: 'rules', ai }
  }

  private async compute(open: PlannedStep[], done: Set<string>, win: WeekWindow, lang: Lang, country: SettlingCountry = 'DE'): Promise<WeekAnswer> {
    const ai = this.deps.ai
    if (open.length === 0) return { week: { days: [], line: '' }, by: 'rules', ai: { status: 'no_candidates', problems: [] } }
    if (!ai) return this.rules(open, done, win, { status: 'disabled', problems: [] })
    // No answer could keep every rule: the AI is not asked (its "failure" would not be its own), ours does its best.
    if (!weekIsPossible(open, done, win)) return this.rules(open, done, win, { status: 'infeasible', problems: [] })

    const started = this.now()
    const tries: string[][] = []
    const record = (status: AiStatus) =>
      this.deps.stats?.record({
        kind: 'week',
        lang,
        at: new Date(started).toISOString(),
        provider: ai.name,
        model: ai.model,
        origin: '-',
        date: win.first,
        departure: '',
        maxMinutes: 0,
        candidates: open.length,
        status,
        tries,
        flags: [],
        ms: this.now() - started,
      })
    const messages = weekMessages(open, done, win, lang, country)
    let problems: string[] = []
    const deadline = started + (this.deps.aiBudgetMs ?? 30_000)
    for (let attempt = 1; attempt <= 2; attempt++) {
      const left = deadline - this.now()
      if (attempt === 2 && left < 5_000) break
      if (!this.aiCalls.tryTake()) {
        if (tries.length) record('unavailable')
        return this.rules(open, done, win, { status: 'unavailable', problems: ['too many AI calls this minute'] })
      }
      let raw: string
      try {
        raw = await ai.completeJson(attempt === 1 ? messages : [...messages, retry(problems)], AbortSignal.timeout(Math.max(1, left)))
      } catch (err) {
        if (err instanceof AiBadAnswerError) {
          problems = [NOT_JSON]
          tries.push(problems)
          continue // a broken JSON answer: asked once more
        }
        console.warn(`AI week: ${(err as Error).message}`)
        record('unavailable')
        return this.rules(open, done, win, { status: 'unavailable', problems: [] })
      }
      problems = parseAndCheck(raw, open, done, win, lang)
      tries.push(problems)
      if (problems.length === 0) {
        record('ok')
        const week = WeekSchema.parse(JSON.parse(raw))
        return { week: { ...week, days: week.days.filter((d) => d.steps.length > 0) }, by: 'ai', ai: { status: 'ok', problems: [] } }
      }
    }
    console.warn(`AI week: no valid plan: ${problems.join('; ')}`)
    record('invalid')
    return this.rules(open, done, win, { status: 'invalid', problems })
  }
}

/** JSON, the schema, then the rules of the graph. */
export function parseAndCheck(raw: string, open: PlannedStep[], done: Set<string>, win: WeekWindow, lang: Lang = 'uk'): string[] {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return ['the answer is not JSON']
  }
  const parsed = WeekSchema.safeParse(data)
  if (!parsed.success) return parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
  return checkWeek(parsed.data, open, done, win, lang)
}

const retry = (problems: string[]): ChatMessage => ({
  role: 'user',
  content: `Your previous answer could not be used: ${problems.join('; ')}. Answer again with one JSON object that follows the schema and keeps every rule.`,
})

function weekMessages(open: PlannedStep[], done: Set<string>, win: WeekWindow, lang: Lang, country: SettlingCountry = 'DE'): ChatMessage[] {
  const steps = open.map((s) => ({
    id: s.id,
    what: STEP_NAMES[s.id] ?? s.id,
    needs: s.needs.filter((n) => !done.has(n)),
    due: s.due,
    deadline: s.kind,
  }))
  return [
    {
      role: 'system',
      content: [
        `You plan the first weeks of an international student who has just moved to ${({ DE: 'Germany', AT: 'Austria', LV: 'Latvia', BE: 'Belgium' } as const)[country]}.`,
        `Lay the given open steps out over these days only: ${win.days.join(', ')}.`,
        'Rules: use only the given step ids, each at most once; a step comes after every step in its "needs" (an earlier day, or earlier in the same day);',
        `no step after its "due" date; a step already overdue (due before ${win.first}) goes this week, as early as you can; every step due by ${win.last} must be planned;`,
        `at most ${PER_DAY} steps a day, spread them out; days in order.`,
        'For each day write one short practical tip and, for the whole week, one cheerful line of Wander, the companion -',
        lang === 'uk'
          ? 'in Ukrainian, addressing the student informally as «ти» (never «Ви») and without words that show a gender (not «готовий/готова»); never the letters ё, ы, э, ъ; German names of offices as they are.'
          : 'in English, friendly and short, no Cyrillic letters; German names of offices as they are.',
        'Answer with one JSON object: {"days":[{"date":"YYYY-MM-DD","steps":["id"],"tip":"..."}],"line":"..."}.',
      ].join(' '),
    },
    { role: 'user', content: JSON.stringify({ days: win.days, steps }) },
  ]
}
