import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiStatsLog, reasonOf, summarize, type AiStatsEntry } from './ai-stats.js'
import type { AiProvider, Verdict } from './ai/types.js'
import { createApp } from './app.js'
import { checkVerdict, SYSTEM_PROMPT, systemPrompt, VerdictService, verdictFlags, type Candidate, type VerdictAnswer } from './verdict.js'

const verdict: Verdict = {
  top: [{ id: 'hunfeld', reason: 'Найближче, є Konrad-Zuse-Museum.' }],
  comparison: 'Hünfeld - 35 хвилин, близько 6° і сухо.',
  warnings: [{ text: 'Перевірте поїзд назад увечері (RE 5).' }],
  quest: {
    cityId: 'hunfeld',
    title: 'Квест у Hünfeld',
    steps: [
      { time: '09:35', title: 'Прибуття', description: 'Виходимо з вокзалу Hünfeld.', xp: 10 },
      { time: '10:00', title: 'Музей', placeId: 'otm:ZUSE', description: 'Konrad-Zuse-Museum.', xp: 20 },
      { time: '12:30', title: 'Обід', description: 'Кава з Deutschland-Ticket у кишені.', xp: 15 },
    ],
  },
  character: { mood: 'happy', line: 'Поїхали!' },
}

const candidates: Candidate[] = [
  {
    id: 'hunfeld',
    name: 'Hünfeld',
    station: 'Hünfeld Bahnhof',
    arrival: '09:35',
    weather: { code: 3, tempMin: 3.6, tempMax: 7.2, rainChance: 10, sunshineHours: 2 },
    places: [{ id: 'otm:ZUSE', name: 'Konrad-Zuse-Museum', category: 'museum' }],
    cafes: [] as Candidate['cafes'],
  } as Candidate,
]

const withComparison = (comparison: string) => JSON.stringify({ ...verdict, comparison })

describe('reasons of the week plans', () => {
  it.each([
    ['unknown step id "x"', 'unknown_step'],
    ['step "a" is planned before "b", which it needs', 'needs_order'],
    ['step "a" is planned on 2026-09-25, after its deadline 2026-09-23', 'deadline'],
    ['step "a" is due by 2026-09-23 but is not planned', 'missing_step'],
    ['day 2026-11-31 is not a day of this week (2026-11-28..2026-12-04)', 'bad_day'],
  ])('%s → %s', (problem, reason) => expect(reasonOf(problem)).toBe(reason))
})

describe('checkVerdict - the language asked for (D07)', () => {
  /** The fixture verdict with every Ukrainian text in English. */
  const inEnglish = (comparison = 'Both are close, the first is warmer.') =>
    JSON.stringify(JSON.parse(JSON.stringify(verdict), (_k, v) => (typeof v === 'string' && /[Ѐ-ӿ]/.test(v) ? 'A short English text.' : v)), null, 0)
      .replace('"comparison":"A short English text."', `"comparison":${JSON.stringify(comparison)}`)

  it('accepts English when English is asked, and refuses Cyrillic in it', () => {
    expect(checkVerdict(inEnglish(), candidates, 'en').problems).toEqual([])
    expect(checkVerdict(inEnglish('Обидва близькі.'), candidates, 'en').problems.join(' ')).toMatch(/comparison: Cyrillic letters, not English/)
    // A Ukrainian answer to an English question: every text is wrong.
    expect(checkVerdict(JSON.stringify(verdict), candidates, 'en').problems.length).toBeGreaterThan(3)
  })

  it('reads English temperatures: "minus 3 degrees", "about 20 degrees"', () => {
    const frost = candidates.map((c) => ({ ...c, weather: { ...c.weather!, tempMin: -5, tempMax: -1 } }))
    expect(checkVerdict(inEnglish('Minus 3 degrees in the morning.'), frost, 'en').problems).toEqual([])
    expect(checkVerdict(inEnglish('About 20 degrees and sunny!'), candidates, 'en').problems.join(' ')).toMatch(/temperature 20°/)
    // A difference is not a temperature.
    expect(checkVerdict(inEnglish('Hünfeld is 12 degrees warmer than the hills.'), candidates, 'en').problems).toEqual([])
    expect(checkVerdict(withComparison('Тут на 12 градусів тепліше.'), candidates).problems).toEqual([])
  })

  it('asks the AI in the language of the app', () => {
    expect(systemPrompt('en')).toMatch(/Write every text in English/)
    expect(systemPrompt('uk')).toMatch(/Write every text in Ukrainian/)
    expect(SYSTEM_PROMPT).toBe(systemPrompt('uk'))
    expect(reasonOf('comparison: Cyrillic letters, not English - write in English')).toBe('not_english')
  })
})

describe('checkVerdict - temperatures as in the forecast', () => {
  it('accepts temperatures within the forecast ± 2°', () => {
    expect(checkVerdict(JSON.stringify(verdict), candidates).problems).toEqual([])
    expect(checkVerdict(withComparison('Від 2° до 9 °C, вдень близько +5 градусів.'), candidates).problems).toEqual([])
  })

  it.each([
    ['a warm invented day', 'Сонячно і +20°!', /temperature 20° is not in the forecast \(4\.\.7°\)/],
    ['a frost that is not there', 'Мороз -5 °C.', /temperature -5°/],
    ['degrees in words', 'Буде 15 градусів.', /temperature 15°/],
    ['a decimal with a comma (as the AI writes it)', 'Від 1 до 11,5 °C.', /temperature 11\.5°/],
  ])('rejects %s', (_name, text, problem) => {
    const { verdict: v, problems } = checkVerdict(withComparison(text), candidates)
    expect(v).toBeNull()
    expect(problems.join(' ')).toMatch(problem)
  })

  it('reads the sign of a frost: "мінус 3 градуси", "3...-1°" (forecast -5..-1)', () => {
    const frost = candidates.map((c) => ({ ...c, weather: { ...c.weather!, tempMin: -5, tempMax: -1 } }))
    expect(checkVerdict(withComparison('Мінус 3 градуси, від 3...-1° вдень.'), frost).problems).toEqual([])
    expect(checkVerdict(withComparison('Плюс 3 градуси.'), frost).problems.join(' ')).toMatch(/temperature 3°/)
  })

  it('leaves angles alone ("поворот на 90°")', () => {
    expect(checkVerdict(withComparison('Поворот на 90° біля ратуші.'), candidates).problems).toEqual([])
  })

  it('checks nothing when no candidate has a forecast', () => {
    const noWeather = candidates.map((c) => ({ ...c, weather: null }))
    expect(checkVerdict(withComparison('+30°'), noWeather).problems).toEqual([])
  })
})

describe('verdictFlags - German names not in the data', () => {
  it('flags nothing when every name is a given town, station or place (and RE, Deutschland-Ticket)', () => {
    expect(verdictFlags(verdict, candidates)).toEqual([])
  })

  it('flags a sight that is not among the places, once', () => {
    const made = { ...verdict, comparison: 'Там є Burg Falkenstein і ще Burg Falkenstein.' }
    expect(verdictFlags(made, candidates)).toEqual(['unknown_name: Burg', 'unknown_name: Falkenstein'])
  })

  it('reads a name with a non-breaking hyphen as one name', () => {
    const odd = { ...verdict, comparison: 'Konrad‑Zuse‑Museum і Roß‑Berg.' }
    expect(verdictFlags(odd, candidates)).toEqual(['unknown_name: Roß-Berg'])
  })

  it('reads accented words whole (Café is not a name)', () => {
    expect(verdictFlags({ ...verdict, comparison: 'Кава в Café.' }, candidates)).toEqual([])
  })

  it('knows the origin town', () => {
    const fromFulda = { ...verdict, comparison: 'З Fulda - 35 хвилин.' }
    expect(verdictFlags(fromFulda, candidates)).toEqual(['unknown_name: Fulda'])
    expect(verdictFlags(fromFulda, candidates, 'Fulda')).toEqual([])
  })
})

// ---- the log through VerdictService -----------------------------------------------------------------

const query = { origin: { id: 'f', name: 'Fulda', lat: 50.55, lon: 9.68 }, departure: new Date('2026-11-21T08:00:00Z'), maxMinutes: 120 }

/** A destination service that always offers the one candidate above. */
const destinations = {
  destinations: async () => ({
    result: {
      origin: { name: 'Fulda', locality: 'Fulda' },
      date: '2026-11-21',
      departure: '2026-11-21T08:00:00Z',
      maxMinutes: 120,
      weights: {},
      cities: [
        {
          id: 'hunfeld', name: 'Hünfeld', kind: 'town', minutes: 35, transfers: 0, arrival: '2026-11-21T08:35:00Z',
          station: { name: 'Hünfeld Bahnhof' }, score: {}, sightsTotal: 6,
          weather: { code: 3, tempMin: 3.6, tempMax: 7.2, precipitationProbability: 10, sunshineHours: 2 },
          places: [{ id: 'otm:ZUSE', name: 'Konrad-Zuse-Museum', category: 'museum' }],
        },
      ],
      stats: { localityFailures: 0 },
      enrichment: { weather: 'ok', placesFailures: 0, placesPaused: false },
    },
    cached: false,
  }),
} as unknown as ConstructorParameters<typeof VerdictService>[0]['destinations']

const answering = (...answers: string[]): AiProvider => ({
  name: 'fake-ai',
  model: 'm',
  completeJson: async () => answers.shift() ?? JSON.stringify(verdict),
})

async function logged(ai: AiProvider): Promise<{ entries: AiStatsEntry[]; result: VerdictAnswer }> {
  const entries: AiStatsEntry[] = []
  const { result } = await new VerdictService({ destinations, ai, stats: { record: (e) => entries.push(e) } }).verdict(query)
  return { entries, result }
}

describe('VerdictService - the research log', () => {
  it('records an answer accepted on the first try, with the town but no coordinates', async () => {
    const { entries } = await logged(answering())
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ status: 'ok', tries: [[]], flags: [], origin: 'Fulda', departure: '09:00', candidates: 1, model: 'm' })
    expect(JSON.stringify(entries[0])).not.toMatch(/50\.55|9\.68/)
  })

  it('logs a user\'s own location as "(location)" - not even its town', async () => {
    const ownLocation = {
      destinations: async (...args: Parameters<typeof destinations.destinations>) => {
        const r = await destinations.destinations(...args)
        return { ...r, result: { ...r.result, origin: { ...r.result.origin, name: '', locality: 'Fulda' } } }
      },
    } as typeof destinations
    const entries: AiStatsEntry[] = []
    await new VerdictService({ destinations: ownLocation, ai: answering(), stats: { record: (e) => entries.push(e) } }).verdict(query)
    expect(entries[0].origin).toBe('(location)')
  })

  it('records the rejected first answer and the accepted second one', async () => {
    const { entries, result } = await logged(answering(withComparison('+25°')))
    expect(result.ai.status).toBe('ok')
    expect(entries[0].tries).toHaveLength(2)
    expect(entries[0].tries[0].map(reasonOf)).toEqual(['temperature'])
    expect(entries[0].tries[1]).toEqual([])
  })

  it('records two rejected answers as invalid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { entries } = await logged(answering('nope', 'nope'))
    expect(entries[0]).toMatchObject({ status: 'invalid', tries: [['the answer is not JSON'], ['the answer is not JSON']] })
    warn.mockRestore()
  })

  it('records the flags of an accepted verdict', async () => {
    const { entries } = await logged(answering(JSON.stringify({ ...verdict, comparison: 'Поруч Schloss Fasanerie.' })))
    expect(entries[0]).toMatchObject({ status: 'ok', flags: ['unknown_name: Schloss', 'unknown_name: Fasanerie'] })
  })
})

// ---- summary, file, endpoint ----------------------------------------------------------------------

const entry = (status: AiStatsEntry['status'], tries: string[][], flags: string[] = []): AiStatsEntry => ({
  at: '2026-11-24T10:00:00.000Z', provider: 'groq', model: 'm', origin: 'Fulda', date: '2026-11-28', departure: '09:00',
  maxMinutes: 120, candidates: 5, status, tries, flags, ms: 2000,
})

describe('summarize', () => {
  it('counts answers, the rejected share, reasons once per answer and flags', () => {
    const s = summarize(
      [
        entry('ok', [[]]),
        entry('ok', [['comparison: temperature 20° is not in the forecast', 'top.0.reason: temperature 21°'], []]),
        entry('invalid', [['the answer is not JSON'], ['top: unknown city id "x"']]),
        entry('ok', [[]], ['unknown_name: Burg']),
        entry('unavailable', []),
      ],
      '2026-11-17T00:00:00.000Z',
    )
    expect(s).toMatchObject({
      verdicts: 5,
      byStatus: { ok: 3, invalid: 1, unavailable: 1 },
      answers: 6,
      rejectedAnswers: 3,
      rejectedShare: 0.5,
      acceptedFirstTry: 2,
      acceptedSecondTry: 1,
      reasons: { temperature: 1, not_json: 1, unknown_city: 1 },
      flags: { unknown_name: 1 },
    })
    // Worth reading by hand: the flagged one first (newest), then the invalid and the second-try one.
    expect(s.recent.map((e) => e.status)).toEqual(['ok', 'invalid', 'ok'])
  })

  it('has no share without answers', () => {
    expect(summarize([], 'x').rejectedShare).toBeNull()
  })
})

describe('AiStatsLog', () => {
  let dir = ''
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  it('appends JSON lines and reads back those from a moment on, skipping broken lines', () => {
    dir = mkdtempSync(join(tmpdir(), 'wb-stats-'))
    const file = join(dir, 'sub', 'ai-stats.jsonl')
    const log = new AiStatsLog(file)
    log.record({ ...entry('ok', [[]]), at: '2026-11-01T00:00:00.000Z' })
    log.record(entry('invalid', [['x']]))
    writeFileSync(file, '{broken\n', { flag: 'a' })
    expect(log.read('2026-11-20T00:00:00.000Z').map((e) => e.status)).toEqual(['invalid'])
    expect(log.read('')).toHaveLength(2)
  })

  it('reads nothing when there is no file yet', () => {
    expect(new AiStatsLog(join(tmpdir(), 'wb-none', 'x.jsonl')).read('')).toEqual([])
  })
})

describe('GET /api/admin/ai-stats', () => {
  const aiStats = { read: () => [entry('ok', [[]])] }
  const app = createApp({ aiStats, adminToken: 'secret-token' })

  it('needs the admin token', async () => {
    expect((await app.request('/api/admin/ai-stats')).status).toBe(401)
    const wrong = await app.request('/api/admin/ai-stats', { headers: { Authorization: 'Bearer nope' } })
    expect(wrong.status).toBe(401)
    expect(await wrong.json()).toMatchObject({ ok: false, error: { code: 'unauthorized' } })
  })

  it('answers the summary with the token', async () => {
    const res = await app.request('/api/admin/ai-stats?days=30', { headers: { Authorization: 'Bearer secret-token' } })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, verdicts: 1, acceptedFirstTry: 1 })
  })

  it('refuses a bad period', async () => {
    const res = await app.request('/api/admin/ai-stats?days=0', { headers: { Authorization: 'Bearer secret-token' } })
    expect(res.status).toBe(400)
  })

  it('does not exist without a configured token', async () => {
    expect((await createApp({ aiStats }).request('/api/admin/ai-stats')).status).toBe(404)
  })
})
