import { describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { CycleError, MissingStepError, settlingPlan, STEPS, STEPS_AT, STEPS_BE, STEPS_LV, topologicalOrder, type SettlingProfile } from './settling.js'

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

describe('Austria (D12c)', () => {
  const at = { arrival: '2027-02-20', semesterStart: '2027-03-01', citizenship: 'eu' as const, erasmus: true, country: 'AT' as const }

  it('uses the Austrian steps: the Meldezettel within 3 days, the ÖH fee by 31 March, no German step', () => {
    const plan = settlingPlan(at)
    const ids = plan.map((s) => s.id)
    expect(ids).toContain('at-meldezettel')
    expect(ids).not.toContain('registration')
    expect(ids.some((id) => ['landlord-confirmation', 'broadcasting-fee', 'semester-ticket'].includes(id))).toBe(false)
    const due = (id: string) => plan.find((s) => s.id === id)?.due
    expect(due('at-meldezettel')).toBe('2027-02-23')
    // the law's last day is 31 March; the student card (a week into the semester) needs it paid, so it is due earlier
    const fee = plan.find((s) => s.id === 'at-oeh-fee')
    expect(fee).toMatchObject({ ownDue: '2027-03-31', pulled: true })
    expect(due('at-oeh-fee')! < '2027-03-31').toBe(true)
    // the landlord's signature comes before the registration
    expect(ids.indexOf('at-meldezettel-signature')).toBeLessThan(ids.indexOf('at-meldezettel'))
  })

  it('the registration certificate for EU citizens, the permit extension for others', () => {
    expect(settlingPlan(at).map((s) => s.id)).toContain('at-registration-certificate')
    const nonEu = settlingPlan({ ...at, citizenship: 'non_eu', visaEnd: '2027-06-30' }).map((s) => s.id)
    expect(nonEu).toContain('at-residence-permit-extension')
    expect(nonEu).not.toContain('at-registration-certificate')
  })

  it('every Austrian step has an official source or is advice', () => {
    for (const s of STEPS_AT) if (s.due.kind !== 'advice') expect(s.source).toMatch(/^https:\/\/(www\.)?(ris\.bka\.gv\.at|oesterreich\.gv\.at|erasmus-plus\.ec\.europa\.eu)/)
  })

  it('no profile country - Germany, as before', () => {
    expect(settlingPlan({ ...at, country: undefined }).map((s) => s.id)).toContain('registration')
  })
})

describe('Latvia (D12d)', () => {
  const lv = { arrival: '2027-01-25', semesterStart: '2027-02-01', citizenship: 'eu' as const, erasmus: true, country: 'LV' as const }
  const ids = (p: SettlingProfile) => settlingPlan(p).map((s) => s.id)

  it('an EU Erasmus semester (up to a year): no registration certificate - the student exemption', () => {
    const semester = ids({ ...lv, studyEnd: '2027-06-30' })
    expect(semester).not.toContain('lv-eu-registration-certificate')
    expect(semester).toContain('learning-agreement')
    expect(semester.some((id) => ['registration', 'at-meldezettel'].includes(id))).toBe(false)
  })

  it('an EU student staying longer, or with no end given: the certificate within 3 months', () => {
    const plan = settlingPlan({ ...lv, studyEnd: '2028-06-30' })
    expect(plan.find((s) => s.id === 'lv-eu-registration-certificate')?.due).toBe('2027-04-24')
    expect(ids(lv)).toContain('lv-eu-registration-certificate')
  })

  it('a non-EU student: declare the residence within a month, the X-ray check, the permit renewal', () => {
    const plan = settlingPlan({ ...lv, citizenship: 'non_eu', visaEnd: '2027-07-31' })
    expect(plan.find((s) => s.id === 'lv-declare-residence')).toMatchObject({ due: '2027-02-24', kind: 'law' })
    expect(plan.map((s) => s.id)).toEqual(expect.arrayContaining(['lv-xray-check', 'lv-residence-permit-renewal']))
    expect(plan.map((s) => s.id)).not.toContain('lv-eu-registration-certificate')
  })

  it('the API takes the country and the study end (a semester: no registration certificate)', async () => {
    const app = createApp()
    const ask = async (extra: string) =>
      ((await (await app.request(`/api/settling/plan?arrival=2027-01-25&semesterStart=2027-02-01&citizenship=eu&erasmus=true&country=LV${extra}`)).json()) as {
        steps: { id: string }[]
      }).steps.map((s) => s.id)
    expect(await ask('&studyEnd=2027-06-30')).not.toContain('lv-eu-registration-certificate')
    expect(await ask('')).toContain('lv-eu-registration-certificate')
  })

  it('every Latvian legal deadline has an official source', () => {
    for (const s of STEPS_LV) if (s.due.kind === 'law') expect(s.source).toMatch(/^https:\/\/likumi\.lv\//)
  })
})

describe('Belgium (D12e)', () => {
  const be = { arrival: '2027-02-01', semesterStart: '2027-02-08', citizenship: 'eu' as const, erasmus: true, country: 'BE' as const }
  const ids = (p: SettlingProfile) => settlingPlan(p).map((s) => s.id)

  it('an EU semester (over three months): the municipality within three months, after admission and insurance', () => {
    const plan = settlingPlan({ ...be, studyEnd: '2027-06-30' })
    expect(plan.find((s) => s.id === 'be-eu-registration')).toMatchObject({ ownDue: '2027-05-01', kind: 'law' })
    expect(plan.map((s) => s.id)).not.toContain('be-eu-short-stay-report')
    const order = plan.map((s) => s.id)
    expect(order.indexOf('be-enrollment')).toBeLessThan(order.indexOf('be-eu-registration'))
    expect(order.indexOf('be-health-insurance')).toBeLessThan(order.indexOf('be-eu-registration'))
  })

  it('an EU stay up to three months: report within 10 days instead', () => {
    const plan = settlingPlan({ ...be, studyEnd: '2027-04-15' })
    expect(plan.find((s) => s.id === 'be-eu-short-stay-report')).toMatchObject({ due: '2027-02-11', kind: 'law' })
    expect(plan.map((s) => s.id)).not.toContain('be-eu-registration')
  })

  it('a non-EU student: the municipality within 8 days, the A card renewed 30 days before it ends', () => {
    const plan = settlingPlan({ ...be, citizenship: 'non_eu', visaEnd: '2027-09-30' })
    expect(plan.find((s) => s.id === 'be-municipality-registration')).toMatchObject({ due: '2027-02-09', kind: 'law' })
    expect(plan.find((s) => s.id === 'be-residence-permit-renewal')).toMatchObject({ due: '2027-08-31', kind: 'law' })
    expect(ids({ ...be, citizenship: 'non_eu' })).not.toContain('be-eu-registration')
    // without the card's end: no made-up renewal date
    expect(ids({ ...be, citizenship: 'non_eu' })).not.toContain('be-residence-permit-renewal')
  })

  it('three calendar months: 1 Feb - 2 May is a long stay, 1 Feb - 1 May a short one', () => {
    expect(ids({ ...be, studyEnd: '2027-05-02' })).toContain('be-eu-registration')
    expect(ids({ ...be, studyEnd: '2027-05-01' })).toContain('be-eu-short-stay-report')
    expect(ids({ ...be, citizenship: 'non_eu', studyEnd: '2027-04-15' })).not.toContain('be-municipality-registration')
  })

  it('the API takes Belgium and its study end', async () => {
    const app = createApp()
    const ask = async (extra: string) =>
      ((await (await app.request(`/api/settling/plan?arrival=2027-02-01&semesterStart=2027-02-08&citizenship=eu&erasmus=true&country=BE${extra}`)).json()) as {
        steps: { id: string }[]
      }).steps.map((s) => s.id)
    expect(await ask('&studyEnd=2027-04-15')).toContain('be-eu-short-stay-report')
    expect(await ask('')).toContain('be-eu-registration')
  })

  it('every Belgian legal deadline has an official source', () => {
    for (const s of STEPS_BE) if (s.due.kind === 'law') expect(s.source).toMatch(/^https:\/\/(ibz\.be|dofi\.ibz\.be|home-affairs\.ec\.europa\.eu)\//)
  })
})
