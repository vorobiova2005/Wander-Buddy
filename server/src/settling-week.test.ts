import { describe, expect, it } from 'vitest'
import type { AiStatsEntry } from './ai-stats.js'
import type { AiProvider } from './ai/types.js'
import { createApp } from './app.js'
import { addDays, settlingPlan, type SettlingProfile } from './settling.js'
import {
  checkWeek,
  openSteps,
  parseAndCheck,
  rulesWeek,
  SettlingWeekService,
  weekIsPossible,
  weekWindow,
  type WeekPlan,
} from './settling-week.js'

const TODAY = '2026-09-22'
const profile: SettlingProfile = { arrival: '2026-09-20', semesterStart: '2026-10-05', citizenship: 'non_eu', visaEnd: '2026-10-10', erasmus: true }
const none = new Set<string>()
const open = openSteps(settlingPlan(profile), none)
const win = weekWindow(TODAY, profile.arrival)!

/** A plan that keeps every rule for this profile on TODAY (written by hand, as the AI should). */
const good: WeekPlan = {
  days: [
    { date: '2026-09-22', steps: ['sim-card', 'health-insurance', 'landlord-confirmation'], tip: 'Почни з дрібниць.' },
    { date: '2026-09-23', steps: ['registration'], tip: 'Запишись у Bürgerbüro зранку.' },
    { date: '2026-09-25', steps: ['enrollment', 'bank-account'], tip: 'Візьми паспорт.' },
  ],
  line: 'Тиждень буде продуктивним!',
}

describe('weekWindow', () => {
  it('is today and six days after, or starts on the moving-in day', () => {
    expect(weekWindow(TODAY, '2026-09-01')).toMatchObject({ first: TODAY, last: '2026-09-28' })
    expect(weekWindow(TODAY, '2026-09-01')!.days).toHaveLength(7)
    expect(weekWindow(TODAY, '2026-09-26')!.days).toEqual(['2026-09-26', '2026-09-27', '2026-09-28'])
    expect(weekWindow(TODAY, '2026-09-29')).toBeNull()
  })
})

describe('checkWeek', () => {
  it('accepts a plan that keeps the rules, with a day of rest', () => {
    expect(checkWeek(good, open, none, win)).toEqual([])
    const rest: WeekPlan = { ...good, days: [good.days[0], good.days[1], { date: '2026-09-24', steps: [], tip: 'Відпочинь.' }, good.days[2]] }
    expect(checkWeek(rest, open, none, win)).toEqual([])
  })

  it.each<[string, (w: WeekPlan) => WeekPlan, RegExp]>([
    ['an unknown step', (w) => ({ ...w, days: [{ ...w.days[0], steps: ['ghost'] }, ...w.days.slice(1)] }), /unknown step id "ghost"/],
    ['a step twice', (w) => ({ ...w, days: [...w.days.slice(0, 2), { ...w.days[2], steps: ['enrollment', 'sim-card'] }] }), /"sim-card" is planned twice/],
    ['a step before what it needs', (w) => ({ ...w, days: [{ ...w.days[0], steps: ['sim-card', 'registration', 'landlord-confirmation'] }, { ...w.days[1], steps: ['health-insurance'] }, w.days[2]] }), /"registration" is planned before "landlord-confirmation"/],
    ['a need never planned', (w) => ({ ...w, days: [{ ...w.days[0], steps: ['sim-card', 'health-insurance'] }, ...w.days.slice(1)] }), /needs "landlord-confirmation", which is neither done nor planned/],
    ['a step after its deadline', (w) => ({ ...w, days: [{ ...w.days[0], steps: ['sim-card', 'landlord-confirmation'] }, w.days[1], { ...w.days[2], steps: ['enrollment', 'bank-account', 'health-insurance'] }] }), /"health-insurance" is planned on 2026-09-25, after its deadline/],
    ['a step due this week left out', (w) => ({ ...w, days: [{ ...w.days[0], steps: ['sim-card', 'landlord-confirmation'] }] }), /"health-insurance" is due by 2026-09-23 but is not planned/],
    ['a day after the week', (w) => ({ ...w, days: [...w.days, { date: '2026-09-29', steps: ['student-card'], tip: 'x' }] }), /2026-09-29 is not a day of this week/],
    ['days out of order', (w) => ({ ...w, days: [w.days[1], w.days[0], w.days[2]] }), /days must be in order/],
    ['Russian letters', (w) => ({ ...w, line: 'Всё получится!' }), /not Ukrainian/],
  ])('refuses %s', (_, change, problem) => {
    expect(checkWeek(change(good), open, none, win).join('\n')).toMatch(problem)
  })

  it('refuses a day that does not exist, even inside the week as text', () => {
    const p: SettlingProfile = { ...profile, arrival: '2026-11-20', semesterStart: '2026-12-01', visaEnd: '2027-01-01' }
    const w = weekWindow('2026-11-28', p.arrival)!
    const steps = openSteps(settlingPlan(p), none)
    const plan: WeekPlan = { days: [{ date: '2026-11-31', steps: ['sim-card'], tip: 'x' }], line: 'y' }
    expect(checkWeek(plan, steps, none, w).join()).toMatch(/2026-11-31 is not a day of this week/)
  })

  it('refuses a day before the moving-in', () => {
    const w = weekWindow(TODAY, '2026-09-24')!
    const steps = openSteps(settlingPlan({ ...profile, arrival: '2026-09-24' }), none)
    const plan: WeekPlan = { days: [{ date: TODAY, steps: ['sim-card'], tip: 'x' }], line: 'y' }
    expect(checkWeek(plan, steps, none, w).join()).toMatch(/2026-09-22 is not a day of this week \(2026-09-24\.\.2026-09-28\)/)
  })

  it('knows a done step', () => {
    const done = new Set(['sim-card'])
    expect(checkWeek(good, openSteps(settlingPlan(profile), done), done, win).join()).toMatch(/"sim-card" is already done/)
  })

  it('refuses what is not JSON or not the schema', () => {
    expect(parseAndCheck('Sure! Here is', open, none, win)).toEqual(['the answer is not JSON'])
    expect(parseAndCheck(JSON.stringify({ days: [{ date: TODAY, steps: ['a', 'b', 'c', 'd'], tip: 'x' }], line: 'y' }), open, none, win)[0]).toMatch(/days\.0\.steps/)
  })
})

describe('rulesWeek', () => {
  /** Every state a student can be in: arrivals and semesters around the day, the steps done so far (needs first). */
  function* states() {
    const base = '2026-09-20'
    for (const citizenship of ['eu', 'non_eu'] as const) {
      for (const erasmus of [true, false]) {
        for (const semester of [-7, 0, 7, 14, 28]) {
          for (const visa of citizenship === 'eu' ? [undefined] : [undefined, 5, 20]) {
            const p: SettlingProfile = {
              arrival: base,
              semesterStart: addDays(base, semester),
              citizenship,
              erasmus,
              ...(visa === undefined ? {} : { visaEnd: addDays(base, visa) }),
            }
            const plan = settlingPlan(p)
            for (let offset = -10; offset <= 45; offset += 2) {
              for (let k = 0; k <= plan.length; k++) yield { p, plan, today: addDays(base, offset), done: new Set(plan.slice(0, k).map((s) => s.id)) }
            }
          }
        }
      }
    }
  }

  it('keeps every rule whenever any valid week exists - and the overdue never push out a step due today', () => {
    let possible = 0
    let impossible = 0
    for (const { p, plan, today, done } of states()) {
      const w = weekWindow(today, p.arrival)
      if (!w) continue
      const steps = openSteps(plan, done)
      if (!weekIsPossible(steps, done, w)) {
        impossible++
        continue
      }
      expect(checkWeek(rulesWeek(steps, done, w), steps, done, w), JSON.stringify({ p, today, done: [...done] })).toEqual([])
      possible++
    }
    expect(possible).toBeGreaterThan(3000)
    expect(impossible).toBeGreaterThan(0) // a late start: too much overdue for three a day
  })

  it("the reviewer's case: three steps due today come before the overdue ones", () => {
    const p: SettlingProfile = { arrival: '2026-09-20', semesterStart: '2026-09-20', citizenship: 'eu', erasmus: true }
    const done = new Set(['health-insurance', 'enrollment'])
    const w = weekWindow('2026-09-27', p.arrival)!
    const steps = openSteps(settlingPlan(p), done)
    expect(checkWeek(rulesWeek(steps, done, w), steps, done, w)).toEqual([])
  })

  it('does the overdue first when nothing else is pressing', () => {
    const w = weekWindow('2026-09-26', profile.arrival)!
    expect(rulesWeek(open, none, w).days[0].steps).toContain('sim-card')
  })

  it('spreads the steps: two a day when the deadlines allow', () => {
    const week = rulesWeek(open, none, win)
    expect(Math.max(...week.days.map((d) => d.steps.length))).toBeLessThanOrEqual(2)
  })
})

describe('SettlingWeekService', () => {
  const ai = (...answers: string[]): AiProvider & { calls: number } => {
    const provider = {
      name: 'fake',
      model: 'm',
      calls: 0,
      async completeJson() {
        return answers[Math.min(provider.calls++, answers.length - 1)]
      },
    }
    return provider
  }
  const service = (provider: AiProvider | null, log: AiStatsEntry[] = [], today = TODAY) =>
    new SettlingWeekService({ ai: provider, today: () => today, stats: { record: (e) => log.push(e) } })

  it("gives the AI's plan when it keeps the rules, and logs it as a week", async () => {
    const log: AiStatsEntry[] = []
    const answer = await service(ai(JSON.stringify(good)), log).week(profile, none)
    expect(answer).toMatchObject({ by: 'ai', ai: { status: 'ok' } })
    expect(answer.week.line).toBe(good.line)
    expect(log).toEqual([expect.objectContaining({ kind: 'week', status: 'ok', tries: [[]], candidates: open.length })])
  })

  it('asks again with the problems, and takes a corrected answer', async () => {
    const provider = ai(JSON.stringify({ ...good, days: [{ ...good.days[0], steps: ['sim-card', 'landlord-confirmation'] }] }), JSON.stringify(good))
    const answer = await service(provider).week(profile, none)
    expect(provider.calls).toBe(2)
    expect(answer.by).toBe('ai')
  })

  it('falls back to the rules after two wrong answers, saying why', async () => {
    const log: AiStatsEntry[] = []
    const answer = await service(ai('not json'), log).week(profile, none)
    expect(answer).toMatchObject({ by: 'rules', ai: { status: 'invalid', problems: ['the answer is not JSON'] } })
    expect(checkWeek(answer.week, open, none, win)).toEqual([])
    expect(log[0]).toMatchObject({ status: 'invalid', tries: [['the answer is not JSON'], ['the answer is not JSON']] })
  })

  it('does not ask the AI when no week can keep every rule - and logs nothing against it', async () => {
    const log: AiStatsEntry[] = []
    const provider = ai(JSON.stringify(good))
    // Five weeks after moving in, nothing done: too much overdue for three a day.
    const answer = await service(provider, log, '2026-10-26').week({ ...profile, visaEnd: '2026-12-01' }, none)
    expect(answer).toMatchObject({ by: 'rules', ai: { status: 'infeasible' } })
    expect(answer.week.days.length).toBeGreaterThan(0)
    expect(provider.calls).toBe(0)
    expect(log).toEqual([])
  })

  it('plans nothing yet for a student who moves in after this week', async () => {
    const provider = ai(JSON.stringify(good))
    const answer = await service(provider).week({ ...profile, arrival: '2026-10-15', semesterStart: '2026-10-20' }, none)
    expect(answer).toMatchObject({ by: 'rules', ai: { status: 'not_yet' }, week: { days: [] } })
    expect(provider.calls).toBe(0)
  })

  it('plans by the rules without an AI, and asks nothing when all is done', async () => {
    expect(await service(null).week(profile, none)).toMatchObject({ by: 'rules', ai: { status: 'disabled' } })
    const all = new Set(settlingPlan(profile).map((s) => s.id))
    expect((await service(ai(JSON.stringify(good))).week(profile, all)).week.days).toEqual([])
  })

  it('answers through the API; unknown done ids are ignored', async () => {
    const app = createApp({ settlingWeek: service(ai(JSON.stringify(good))) })
    const res = await app.request('/api/settling/week?arrival=2026-09-20&semesterStart=2026-10-05&citizenship=non_eu&visaEnd=2026-10-10&erasmus=true&done=ghost')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, by: 'ai' })
    expect((await app.request('/api/settling/week?arrival=x&semesterStart=2026-10-05&citizenship=eu')).status).toBe(400)
  })
})
