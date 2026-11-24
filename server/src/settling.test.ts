import { describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { CycleError, MissingStepError, settlingPlan, STEPS, topologicalOrder, type SettlingProfile } from './settling.js'

const profile: SettlingProfile = { arrival: '2026-09-20', semesterStart: '2026-10-05', citizenship: 'eu', erasmus: true }
const ids = (xs: { id: string }[]) => xs.map((x) => x.id)
const step = (id: string, ...needs: string[]) => ({ id, needs })

describe('topologicalOrder', () => {
  it('puts every step after the steps it needs', () => {
    const steps = [step('bank', 'registration'), step('registration', 'landlord'), step('landlord'), step('sim')]
    const order = ids(topologicalOrder(steps))
    for (const s of steps) for (const n of s.needs) expect(order.indexOf(n)).toBeLessThan(order.indexOf(s.id))
    expect(order).toHaveLength(4)
  })

  it('takes the most urgent ready step first, ties by the catalog order', () => {
    const due: Record<string, string> = { a: '2026-10-10', b: '2026-10-01', c: '2026-10-01' }
    expect(ids(topologicalOrder([step('a'), step('b'), step('c')], (s) => due[s.id]))).toEqual(['b', 'c', 'a'])
  })

  it('is the same for the same input', () => {
    const steps = [step('x'), step('y'), step('z', 'x', 'y')]
    expect(ids(topologicalOrder(steps))).toEqual(ids(topologicalOrder([...steps])))
  })

  it('reports a circle with the steps in it', () => {
    const circle = [step('a', 'c'), step('b', 'a'), step('c', 'b'), step('free')]
    expect(() => topologicalOrder(circle)).toThrow(CycleError)
    try {
      topologicalOrder(circle)
    } catch (err) {
      const cycle = (err as CycleError).cycle
      expect(cycle[0]).toBe(cycle.at(-1))
      expect(new Set(cycle)).toEqual(new Set(['a', 'b', 'c']))
    }
  })

  it('reports a step that needs itself', () => {
    expect(() => topologicalOrder([step('a', 'a')])).toThrow(CycleError)
  })

  it('reports a need that is not a step', () => {
    expect(() => topologicalOrder([step('a', 'ghost')])).toThrow(MissingStepError)
  })
})

describe('settlingPlan', () => {
  it('the whole catalog is a valid graph for every kind of profile', () => {
    for (const citizenship of ['eu', 'non_eu'] as const) {
      for (const erasmus of [true, false]) expect(() => settlingPlan({ ...profile, citizenship, erasmus })).not.toThrow()
    }
    expect(new Set(STEPS.map((s) => s.id)).size).toBe(STEPS.length)
  })

  it('gives the registration two weeks after moving in (§ 17 BMG)', () => {
    const reg = settlingPlan(profile).find((s) => s.id === 'registration')!
    expect(reg).toMatchObject({ due: '2026-10-04', kind: 'law' })
    expect(reg.source).toMatch(/bmg\/__17/)
  })

  it('never has a step due after a step that needs it', () => {
    for (const p of [profile, { ...profile, citizenship: 'non_eu' as const, visaEnd: '2026-09-25' }]) {
      const plan = settlingPlan(p)
      const due = new Map(plan.map((s) => [s.id, s.due]))
      for (const s of plan) for (const n of s.needs) expect(due.get(n)! <= s.due).toBe(true)
    }
  })

  it('pulls deadlines back along the graph: an early visa end makes the registration and enrollment due sooner', () => {
    const plan = settlingPlan({ ...profile, citizenship: 'non_eu', visaEnd: '2026-09-28' })
    const of = (id: string) => plan.find((s) => s.id === id)!
    expect(of('residence-permit')).toMatchObject({ due: '2026-09-28', kind: 'law', pulled: false })
    expect(of('registration')).toMatchObject({ due: '2026-09-28', ownDue: '2026-10-04', pulled: true })
    expect(of('enrollment')).toMatchObject({ due: '2026-09-28', ownDue: '2026-10-05', pulled: true })
    expect(of('landlord-confirmation')).toMatchObject({ due: '2026-09-27', pulled: false })
  })

  it('without a known visa end gives 90 days', () => {
    const permit = settlingPlan({ ...profile, citizenship: 'non_eu' }).find((s) => s.id === 'residence-permit')!
    expect(permit.due).toBe('2026-12-19')
  })

  it('shows only the steps that apply', () => {
    const eu = ids(settlingPlan(profile))
    expect(eu).not.toContain('residence-permit')
    expect(eu).toContain('learning-agreement')
    expect(ids(settlingPlan({ ...profile, erasmus: false }))).not.toContain('learning-agreement')
    expect(ids(settlingPlan({ ...profile, citizenship: 'non_eu' }))).toContain('residence-permit')
  })

  it('orders the plan urgent-first within the dependencies', () => {
    const plan = settlingPlan(profile)
    expect(plan[0].id).toBe('sim-card')
    expect(ids(plan).indexOf('registration')).toBeLessThan(ids(plan).indexOf('bank-account'))
    expect(ids(plan).indexOf('enrollment')).toBeLessThan(ids(plan).indexOf('course-registration'))
  })
})

describe('GET /api/settling/plan', () => {
  const app = createApp()
  it('answers the plan of a profile', async () => {
    const res = await app.request('/api/settling/plan?arrival=2026-09-20&semesterStart=2026-10-05&citizenship=non_eu&erasmus=false&visaEnd=2026-12-01')
    const body = (await res.json()) as { ok: boolean; steps: { id: string; due: string }[] }
    expect(res.status).toBe(200)
    expect(body.steps.find((s) => s.id === 'residence-permit')?.due).toBe('2026-12-01')
  })

  it.each([
    'arrival=2026-02-30&semesterStart=2026-10-05&citizenship=eu',
    'arrival=2026-09-20&semesterStart=2026-10-05&citizenship=mars',
    'arrival=2026-09-20&citizenship=eu',
    'arrival=2026-09-20&semesterStart=2026-10-05&citizenship=eu&visaEnd=soon',
  ])('refuses %s', async (query) => {
    expect((await app.request(`/api/settling/plan?${query}`)).status).toBe(400)
  })
})
