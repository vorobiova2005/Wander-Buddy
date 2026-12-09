import type { AiStatsRecorder } from './ai-stats.js'
import { RateLimiter, TtlCache } from './cache.js'
import { AiBadAnswerError, NOT_JSON, VERDICT_JSON_SCHEMA, VerdictSchema, type AiProvider, type ChatMessage, type Verdict } from './ai/types.js'
import type { Destination, DestinationService, Destinations } from './destinations.js'
import { transportOf, type ReachabilityQuery, type Transport } from './reachability.js'
import type { Weights } from './scoring.js'
import { DEFAULT_ZONE } from './time.js'

/**
 * Data → computation → AI. The formula ranks; the AI explains, compares, warns and plans the day - choosing only
 * among the candidates and naming them by id. Its answer is checked against VerdictSchema and the ids; anything
 * wrong or unavailable → the computed ranking without the AI (never an error for the user).
 */

/** What the AI sees about one destination - compact, with ids. */
export type Candidate = {
  id: string
  name: string
  kind: Destination['kind']
  minutes: number
  transfers: number
  /** Arrival, local time HH:MM. */
  arrival: string
  station: string
  score: Destination['score']
  weather: {
    code: number
    tempMin: number
    tempMax: number
    rainChance: number | null
    sunshineHours: number
  } | null
  sightsTotal: number | null
  /** Sights, up to 8 - the best first. */
  places: CandidatePlace[]
  /** Cafés apart from the sights: 8 sights must not crowd them out of the lunch break. */
  cafes: CandidatePlace[]
}

type CandidatePlace = { id: string; name: string; category: string }

/** Every place the AI may name in a town: its sights and its cafés. */
const placesOf = (c: Candidate): CandidatePlace[] => [...c.places, ...c.cafes]

/** ok - verdict checked; disabled - no AI configured; unavailable - the AI failed; invalid - it answered wrongly twice. */
export type AiStatus = 'ok' | 'disabled' | 'unavailable' | 'invalid' | 'no_candidates'

/** The language the AI writes its texts in - the app's language (D07). */
export type Lang = 'uk' | 'en'
export const parseLang = (value: string | undefined): Lang => (value === 'en' ? 'en' : 'uk')

export type VerdictAnswer = {
  origin: Destinations['origin']
  date: string
  departure: string
  maxMinutes: number
  weights: Weights
  candidates: Candidate[]
  /** The checked AI verdict, or null - then `fallback` is the answer. */
  verdict: Verdict | null
  /** The ranking by the formula alone (candidate ids, best first): what the UI shows without a verdict. */
  fallback: string[]
  /** How complete the data under the candidates was (weather, places) - "no weather" is not "nice weather". */
  enrichment: Destinations['enrichment']
  ai: { status: AiStatus; provider: string | null; model: string | null; problems: string[] }
}

type Deps = {
  destinations: DestinationService
  ai: AiProvider | null
  /** How many of the best towns the AI chooses from. */
  candidates?: number
  /** A checked verdict on complete data is reused this long (the free plan has 1 000 requests a day). */
  ttlMs?: number
  /** A failed verdict, or one on incomplete data, is kept only this long. */
  failureTtlMs?: number
  /** After the AI fails (429, down), nobody asks it for this long - the free plan has 8 000 tokens a minute. */
  pauseMs?: number
  /**
   * Both tries together get at most this long. The web proxy waits 90 s for the whole request, and the towns
   * may already have taken a part of it; past the budget the user gets the formula's ranking, not an error page.
   */
  aiBudgetMs?: number
  /**
   * New verdicts per minute for the whole server. The free plan has 8 000 tokens a minute and one call is about
   * 4 000 (`docs/ai-verdict.md`), so one verdict a minute. Its second try is not counted: it is rare (an answer
   * that fails the checks), and if Groq refuses it for the quota, the AI pauses and the user gets the ranking.
   */
  verdictsPerMinute?: number
  /** Where each verdict asked of the AI is recorded (tries, problems, outcome) - the research log. */
  stats?: AiStatsRecorder
  now?: () => number
}

export class VerdictService {
  private readonly cache: TtlCache<VerdictAnswer>
  private readonly inflight = new Map<string, Promise<VerdictAnswer>>()
  /** AI-wide breaker: until this moment every request gets the ranking without asking the AI. */
  private pausedUntil = 0
  private readonly newVerdicts: RateLimiter

  constructor(private readonly deps: Deps) {
    this.cache = new TtlCache(deps.ttlMs ?? 6 * 3600_000, 500, () => this.now())
    this.newVerdicts = new RateLimiter(deps.verdictsPerMinute ?? 1, 60_000, () => this.now())
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  async verdict(query: ReachabilityQuery, lang: Lang = 'uk'): Promise<{ result: VerdictAnswer; cached: boolean }> {
    const key = [
      lang,
      this.deps.ai ? `${this.deps.ai.name}:${this.deps.ai.model}` : 'none',
      `${query.origin.lat.toFixed(3)},${query.origin.lon.toFixed(3)}`,
      query.departure.toISOString(),
      query.maxMinutes,
      transportOf(query.origin.country),
    ].join('|')
    const hit = this.cache.get(key)
    if (hit) return { result: hit, cached: true }
    const running = this.inflight.get(key)
    if (running) return { result: await running, cached: false }
    const work = this.compute(query, key, lang).finally(() => this.inflight.delete(key))
    this.inflight.set(key, work)
    return { result: await work, cached: false }
  }

  private async compute(query: ReachabilityQuery, key: string, lang: Lang): Promise<VerdictAnswer> {
    const { result: dest } = await this.deps.destinations.destinations(query, { villages: false })
    const candidates = dest.cities.slice(0, this.deps.candidates ?? 5).map((d) => toCandidate(d, dest.zone))
    const answer: VerdictAnswer = {
      origin: dest.origin,
      date: dest.date,
      departure: dest.departure,
      maxMinutes: dest.maxMinutes,
      weights: dest.weights,
      candidates,
      verdict: null,
      fallback: candidates.map((c) => c.id),
      enrichment: dest.enrichment,
      ai: { status: 'disabled', provider: this.deps.ai?.name ?? null, model: this.deps.ai?.model ?? null, problems: [] },
    }
    // Data with gaps (towns not looked up, no weather, places failed or paused) heals in minutes: do not keep a
    // verdict on it for hours - the list of towns would soon differ from the verdict over it.
    const complete =
      dest.stats.localityFailures === 0 &&
      dest.enrichment.weather !== 'unavailable' &&
      dest.enrichment.placesFailures === 0 &&
      !dest.enrichment.placesPaused

    if (candidates.length === 0) return this.keep(key, { ...answer, ai: { ...answer.ai, status: 'no_candidates' } }, complete)
    if (!this.deps.ai) return this.keep(key, answer, complete)
    if (this.now() < this.pausedUntil) {
      return this.keep(key, { ...answer, ai: { ...answer.ai, status: 'unavailable', problems: ['the AI is paused after a failure'] } }, false)
    }

    const messages = buildMessages(dest, candidates, lang)
    let problems: string[] = []
    const started = this.now()
    const deadline = started + (this.deps.aiBudgetMs ?? 40_000)
    // The research log: every answer's problems in order ([] = accepted); a try that got no answer adds nothing.
    const tries: string[][] = []
    const record = (status: AiStatus, flags: string[] = []) =>
      this.deps.stats?.record({
        at: new Date(started).toISOString(),
        provider: answer.ai.provider,
        model: answer.ai.model,
        // A typed origin's town; a user's own location ("Я тут", no name) is never written to disk, not even its town.
        origin: dest.origin.name ? (dest.origin.locality ?? dest.origin.name) : '(location)',
        date: dest.date,
        departure: localTime(dest.departure, dest.zone),
        maxMinutes: dest.maxMinutes,
        transport: dest.transport,
        candidates: candidates.length,
        status,
        tries,
        flags,
        lang,
        ms: this.now() - started,
      })
    // Two tries: the second one is told what was wrong with the first.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const left = deadline - this.now()
      // Too little time left for a real second answer: the first one's problems stand.
      if (attempt === 2 && left < 5_000) {
        problems = [...problems, 'no time left for a second try']
        break
      }
      // Too many new verdicts this minute: the ranking without the AI, kept only seconds - a slot frees up soon.
      if (attempt === 1 && !this.newVerdicts.tryTake()) {
        return this.keep(key, { ...answer, ai: { ...answer.ai, status: 'unavailable', problems: ['too many new verdicts this minute'] } }, false, 10_000)
      }
      const ask = attempt === 1 ? messages : [...messages, retryMessage(problems)]
      const budget = AbortSignal.timeout(Math.max(1, left))
      let raw: string
      try {
        raw = await this.deps.ai.completeJson(ask, budget)
      } catch (err) {
        // A broken JSON answer: asked once more, like any wrong answer - no pause for everybody.
        if (err instanceof AiBadAnswerError) {
          problems = [NOT_JSON]
          tries.push(problems)
          continue
        }
        // Our own time budget ran out: the AI is slow this once, not broken - no pause for everybody.
        if (budget.aborted) {
          console.warn(`AI: out of the ${(this.deps.aiBudgetMs ?? 40_000) / 1000} s budget on try ${attempt}`)
          const status = attempt === 1 ? 'unavailable' : 'invalid'
          record(status)
          return this.keep(key, { ...answer, ai: { ...answer.ai, status, problems: [...problems, 'the AI did not answer in time'] } }, false)
        }
        const pause = this.deps.pauseMs ?? 60_000
        this.pausedUntil = this.now() + pause
        console.warn(`AI: ${(err as Error).message}; pausing the AI for ${pause / 1000} s`)
        record('unavailable')
        return this.keep(key, { ...answer, ai: { ...answer.ai, status: 'unavailable', problems: [] } }, false)
      }
      const checked = checkVerdict(raw, candidates, lang)
      tries.push(checked.problems)
      if (checked.verdict) {
        // The "unknown German name" heuristic needs a text that is not itself in Latin letters: Ukrainian only.
        record('ok', lang === 'uk' ? verdictFlags(checked.verdict, candidates, dest.origin.locality ?? dest.origin.name) : [])
        return this.keep(key, { ...answer, verdict: checked.verdict, ai: { ...answer.ai, status: 'ok', problems: [] } }, complete)
      }
      problems = checked.problems
    }
    console.warn(`AI: no valid verdict: ${problems.join('; ')}`)
    record('invalid')
    return this.keep(key, { ...answer, ai: { ...answer.ai, status: 'invalid', problems } }, false)
  }

  private keep(key: string, answer: VerdictAnswer, good: boolean, ttlMs?: number): VerdictAnswer {
    this.cache.set(key, answer, ttlMs ?? (good ? undefined : (this.deps.failureTtlMs ?? 2 * 60_000)))
    return answer
  }
}

/**
 * Is the raw answer a verdict we can show? JSON, the schema, and every id from the candidates: the top towns,
 * the quest city (= the first of the top), the quest's places (of that city), the warnings.
 */
export function checkVerdict(raw: string, candidates: Candidate[], lang: Lang = 'uk'): { verdict: Verdict | null; problems: string[] } {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { verdict: null, problems: ['the answer is not JSON'] }
  }
  const parsed = VerdictSchema.safeParse(data)
  if (!parsed.success) {
    return {
      verdict: null,
      problems: parsed.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    }
  }
  const v = parsed.data
  const byId = new Map(candidates.map((c) => [c.id, c]))
  const problems: string[] = []
  const topIds = v.top.map((t) => t.id)
  topIds.filter((id) => !byId.has(id)).forEach((id) => problems.push(`top: unknown city id "${id}"`))
  if (new Set(topIds).size !== topIds.length) problems.push('top: the same city twice')
  if (v.quest.cityId !== topIds[0]) problems.push(`quest.cityId must be the first of top ("${topIds[0]}")`)
  const questCity = byId.get(v.quest.cityId)
  const placeIds = new Set(questCity ? placesOf(questCity).map((p) => p.id) : [])
  v.quest.steps
    .filter((s) => s.placeId && !placeIds.has(s.placeId))
    .forEach((s) => problems.push(`quest step "${s.title}": place id "${s.placeId}" is not a place of ${v.quest.cityId}`))
  v.warnings
    .filter((w) => w.id && !byId.has(w.id))
    .forEach((w) => problems.push(`warning: unknown city id "${w.id}"`))
  // The day goes forward from the arrival - also past midnight after a late train (23:10 → 00:20 is later).
  const times = v.quest.steps.map((s) => s.time)
  const start = questCity?.arrival || times[0]
  const offsets = times.map((t) => minutesAfter(start, t))
  if (offsets.some((m, i) => i > 0 && m < offsets[i - 1])) problems.push('quest steps must be in time order')
  // A step before the arrival: far behind it (wrapping round the clock), or - for a day that cannot run past
  // midnight (arrival before 20:00) - any time earlier than the arrival.
  const arrival = questCity?.arrival
  if (arrival && (offsets[0] > MAX_QUEST_MINUTES || (arrival < LATE_ARRIVAL && times.some((t) => t < arrival)))) {
    problems.push(`quest starts at ${times[0]}, before the arrival at ${arrival}`)
  }
  if (offsets.at(-1)! > MAX_QUEST_MINUTES) problems.push(`the quest must fit into ${MAX_QUEST_MINUTES / 60} hours after the arrival`)
  problems.push(...idsInTexts(v, candidates))
  problems.push(...wrongLanguage(verdictTexts(v), lang))
  problems.push(...wrongTemperatures(v, candidates))
  return problems.length ? { verdict: null, problems } : { verdict: v, problems: [] }
}

/** A temperature in a text may be off the forecast by this much (rounding, "about"). */
const TEMPERATURE_SLACK = 2

/** "8°", "-3 °C", "−1°", "1,5 °C", "3...-1°", "12 градусів", "мінус 3 градуси", "minus 3 degrees" → the number. */
// Not a difference: "2 degrees warmer", "на 2 градуси тепліше".
const TEMPERATURE = /(?<!\d[,.]?)(?:(мінус|плюс|minus|plus)\s+)?([+\-−]?\d{1,2}(?:[.,]\d)?)\s?(?:°|градус|degree)(?![\p{L}]*\s*[CС]?\s*(?:warmer|colder|higher|lower|тепліш|холодніш|вищ|нижч))/giu

/** Beyond this it is an angle ("поворот на 90°"), not a German day's temperature. */
const MAX_TEMPERATURE = 50

/**
 * Every temperature the texts mention lies within the forecast of the candidates (their lowest minimum to their
 * highest maximum, ± the slack). An invented "sunny 20°" on a 5° day is the AI making up the weather.
 */
function wrongTemperatures(v: Verdict, candidates: Candidate[]): string[] {
  const forecasts = candidates.flatMap((c) => (c.weather ? [c.weather] : []))
  if (forecasts.length === 0) return []
  const low = Math.round(Math.min(...forecasts.map((w) => w.tempMin)))
  const high = Math.round(Math.max(...forecasts.map((w) => w.tempMax)))
  return verdictTexts(v).flatMap(([field, text]) =>
    [...text.matchAll(TEMPERATURE)]
      .map((m) => Number(m[2].replace('−', '-').replace(',', '.')) * (m[1] && /^(мінус|minus)$/i.test(m[1]) ? -1 : 1))
      .filter((t) => Math.abs(t) <= MAX_TEMPERATURE)
      .filter((t) => t < low - TEMPERATURE_SLACK || t > high + TEMPERATURE_SLACK)
      .map((t) => `${field}: temperature ${t}° is not in the forecast (${low}..${high}°) - use the given weather`),
  )
}

/** Latin words that are not place names: tickets, transport, the app. */
// transport words of Germany and Austria (D12: the 'all' prompt invites long-distance trains and coaches)
const NOT_NAMES = new Set(['deutschland-ticket', 'deutschlandticket', 'bahn', 'navigator', 'café', 'cafe', 'wander', 'buddy', 'google', 'maps', 'openstreetmap', 'railjet', 'westbahn', 'klimaticket', 'flixbus', 'flixtrain', 'nightjet', 'cityjet'])

/**
 * Flags, not problems: an accepted verdict is kept, the flag goes into the AI stats to be judged by hand.
 * `unknown_name`: the texts are Ukrainian, so a capitalised Latin word is a German name - one that is not in any
 * given town, station or place may be a made-up sight. Heuristic (an adjective "Hünfelder" is flagged too): the
 * share of true finds is measured first, only then may it reject answers.
 */
export function verdictFlags(v: Verdict, candidates: Candidate[], origin?: string): string[] {
  const given = [origin, ...candidates.flatMap((c) => [c.name, c.station, ...c.places.map((p) => p.name)])]
  const known = new Set(given.filter(Boolean).join(' ').toLowerCase().split(/[^\p{L}-]+/u))
  const unknown = verdictTexts(v)
    // The AI writes hyphens as U+2010/U+2011 too ("Roß‑Berg"): one name, not two words.
    .map(([field, text]): [string, string] => [field, text.replace(/[‐‑]/g, '-')])
    .flatMap(([, text]) => text.match(/(?<!\p{L})[A-ZÄÖÜ][\p{L}-]*/gu) ?? [])
    // RE, RB, DB, ICE: lines and operators, not places.
    .filter((w) => !/^[A-ZÄÖÜ]{1,3}$/.test(w))
    .map((w) => w.replace(/-+$/, ''))
    .filter((w) => !known.has(w.toLowerCase()) && !NOT_NAMES.has(w.toLowerCase()))
  return [...new Set(unknown)].map((w) => `unknown_name: ${w}`)
}

/** Letters of Russian that Ukrainian has not (ё ы э ъ): a text with them is not Ukrainian ("Лаутершлёсчен"). */
export const NOT_UKRAINIAN = /[ёЁыЫэЭъЪ]/

const CYRILLIC = /[\u0400-\u04FF]/

/**
 * The fields written in a language other than the one asked for - asked again, like a wrong id. Ukrainian: no letters
 * Ukrainian has not (ё, ы, э, ъ); English: no Cyrillic at all (German names are Latin anyway).
 */
export function wrongLanguage(texts: [string, string][], lang: Lang): string[] {
  return lang === 'uk'
    ? [
        ...texts
          .filter(([, text]) => NOT_UKRAINIAN.test(text))
          .map(([field]) => `${field}: letters that are not Ukrainian (ё, ы, э, ъ) - write in Ukrainian, place names as given`),
        ...texts
          .filter(([, text]) => gendered(text))
          .map(([field, text]) => `${field}: a word that shows a gender ("${gendered(text)}") - address the student without it ("Готово?", "лишилося кілька кроків")`),
      ]
    : texts.filter(([, text]) => CYRILLIC.test(text)).map(([field]) => `${field}: Cyrillic letters, not English - write in English`)
}

const L = '\\p{L}'
/** "ти … вільний / готова / радий": an adjective of the student's gender within a few words after "ти". */
const GENDERED_ADJECTIVE = new RegExp(
  `(?<!${L})ти(?!${L})[^.!?,;]{0,25}?(?<!${L})((?:готов|вільн|рад|задоволен|щаслив|голодн|втомлен|впевнен|здатн|певн)(?:ий|а))(?!${L})`,
  'iu',
)
/** "ти зробив / пройшла": a past-tense verb right after "ти" (a word or two between at most). */
const GENDERED_PAST = new RegExp(`(?<!${L})ти\\s+(?:(?:вже|ще|точно|майже|сьогодні)\\s+)?(${L}{3,}(?:в|ла))(?!${L})`, 'iu')
/** "Готовий до пригод?" - at the start of a sentence, without "ти". */
// not "Вільний" / "Рада": "Вільний день у Фульді", "Рада міста" are not about the student
const GENDERED_START = new RegExp(`(?:^|[.!?]\\s+)(Готов(?:ий|а))(?!${L})`, 'u')

/**
 * The first word of a text that shows the student's gender, or "" - the prompts ask to address «ти» without such
 * words; seen in a live answer on 02.12.2026: «Ти вже майже вільний» (_ideas/2026-12-02-ai-gendered-words.md).
 * Only the common forms: a cheap check, not a grammar.
 */
export function gendered(text: string): string {
  return (GENDERED_ADJECTIVE.exec(text)?.[1] ?? GENDERED_PAST.exec(text)?.[1] ?? GENDERED_START.exec(text)?.[1]) || ''
}

/** Every text field of a verdict that people read, with its path. */
function verdictTexts(v: Verdict): [string, string][] {
  return [
    ...v.top.map((t, i): [string, string] => [`top.${i}.reason`, t.reason]),
    ['comparison', v.comparison],
    ...v.warnings.map((w, i): [string, string] => [`warnings.${i}.text`, w.text]),
    ['quest.title', v.quest.title],
    ...v.quest.steps.flatMap((s, i): [string, string][] => [
      [`quest.steps.${i}.title`, s.title],
      [`quest.steps.${i}.description`, s.description],
    ]),
    ['character.line', v.character.line],
  ]
}

/** Only after an arrival this late may a quest run past midnight. */
const LATE_ARRIVAL = '20:00'

/** A day trip's quest ends within this many minutes of the arrival. */
const MAX_QUEST_MINUTES = 16 * 60

/** Minutes from `from` to `to` (both HH:MM), going forward over midnight: 23:10 → 00:20 is 70. */
export function minutesAfter(from: string, to: string): number {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  return (m(to) - m(from) + 1440) % 1440
}

/**
 * Ids belong in the id fields only: the texts are read by people. Finds a city id, a place id, or anything shaped
 * like a place id (`otm:…`, by the prefixes of the given places) in a text field.
 */
function idsInTexts(v: Verdict, candidates: Candidate[]): string[] {
  const texts = verdictTexts(v)
  const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const prefixes = [
    ...new Set(candidates.flatMap((c) => placesOf(c).filter((p) => p.id.includes(':')).map((p) => p.id.split(':')[0] + ':'))),
  ]
  const patterns = [
    // City ids are lowercase slugs ("hunfeld"); names in the texts are written as names ("Hünfeld").
    ...candidates.map((c) => new RegExp(`(?<![\\p{L}\\p{N}-])${escape(c.id)}(?![\\p{L}\\p{N}-])`, 'u')),
    ...prefixes.map((p) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(p)}\\S`, 'u')),
  ]
  return texts
    .filter(([, text]) => patterns.some((re) => re.test(text)))
    .map(([field]) => `${field}: an id in the text - write the name of the place or town, ids go only into the id fields`)
}

const LANGUAGE_RULES: Record<Lang, string> = {
  uk: `- Write every text in Ukrainian: friendly, short, concrete. The character line may be playful. Use Ukrainian
  words ("кава", not "кофе") and never the letters ё, ы, э, ъ.`,
  en: `- Write every text in English: friendly, short, concrete. The character line may be playful. No Cyrillic letters.`,
}
const IMPERATIVE: Record<Lang, string> = {
  uk: '("Загляньте до музею…", "Піднімемося на…"), never in the past tense ("Відвідали…")',
  en: '("Look inside the museum…", "We\'ll climb up to…"), never in the past tense ("We visited…")',
}

const TRANSPORT_LINE: Record<Transport, string> = {
  regional: 'You help to choose a day trip by regional transport (Deutschland-Ticket) and turn the day into a small quest.',
  all: 'You help to choose a day trip by train or coach (any, long-distance too) and turn the day into a small quest.',
}

export const systemPrompt = (lang: Lang, transport: Transport = 'regional') => `You are Wander Buddy, a cheerful travel companion for international exchange students in Europe.
${TRANSPORT_LINE[transport]}

You get the candidates already ranked by a scoring formula: score 0-100 with parts trip, weather and places (0-1 each).
Rules:
- Choose ONLY among the candidates. In the id fields ("id", "cityId", "placeId") use ONLY the ids given.
- Texts are read by people: in every text write the NAMES of towns and places, never an id (no "otm:…", no "hunfeld").
${LANGUAGE_RULES[lang]}
- Names of towns and places: write them exactly as given in the candidates (the original German name, as on the
  map: "Kloster Schlüchtern", "Lauterschlösschen"). Do not translate or transliterate them - people look for them
  on signs and in maps.
- "top": up to 3 destinations, best first. Follow the ranking unless you have a clear reason; if you change it, say why.
- "comparison": how the top destinations differ (trip time, weather, what there is to see).
- "warnings": rain or cold, long trips, transfers; always remind to check the train back in the evening.
- "quest": a plan for the day in the FIRST destination of "top" ("cityId" = its id). Steps start at the arrival time
  given for that city, local times HH:MM in order, 3-8 steps. Put "placeId" on a step at one of that city's
  "places" or "cafes". Include a lunch or coffee break: at one of the city's "cafes" if it has any.
  "xp" 5-100 per step - more for a bigger effort.
  The quest is a plan for the coming day: write step titles and descriptions as invitations in the imperative or the future tense
  ${IMPERATIVE[lang]}.
- Name ONLY places given in the city's "places" and "cafes". Never invent a restaurant, café, museum or any other
  place, and never name one you know from elsewhere: you cannot know whether it exists or is open. With no café
  given, write the break without a name.
- "character": "mood" one of happy, excited, thoughtful, worried, and one "line" the companion says.
Answer with ONE JSON object that matches this JSON Schema exactly, and nothing else:
${JSON.stringify(VERDICT_JSON_SCHEMA)}`

/** The Ukrainian prompt for Germany (regional transport), as documented in docs/ai-verdict.md. */
export const SYSTEM_PROMPT = systemPrompt('uk')

export function buildMessages(dest: Destinations, candidates: Candidate[], lang: Lang = 'uk'): ChatMessage[] {
  const context = {
    origin: dest.origin.locality ?? dest.origin.name,
    date: dest.date,
    departure: localTime(dest.departure, dest.zone),
    maxMinutes: dest.maxMinutes,
    candidates,
  }
  return [
    { role: 'system', content: systemPrompt(lang, dest.transport) },
    { role: 'user', content: JSON.stringify(context) },
  ]
}

function retryMessage(problems: string[]): ChatMessage {
  return {
    role: 'user',
    content: `Your previous answer could not be used: ${problems.join('; ')}. Answer again with one JSON object that follows the schema and uses only the given ids.`,
  }
}

export function toCandidate(d: Destination, zone = DEFAULT_ZONE): Candidate {
  return {
    id: d.id,
    name: d.name,
    kind: d.kind,
    minutes: d.minutes,
    transfers: d.transfers,
    arrival: localTime(d.arrival, zone),
    station: d.station.name,
    score: d.score,
    weather: d.weather
      ? {
          code: d.weather.code,
          tempMin: d.weather.tempMin,
          tempMax: d.weather.tempMax,
          rainChance: d.weather.precipitationProbability,
          sunshineHours: d.weather.sunshineHours,
        }
      : null,
    sightsTotal: d.sightsTotal,
    places: d.places.filter((p) => p.category !== 'food').slice(0, 8).map(toCandidatePlace),
    cafes: d.places.filter((p) => p.category === 'food').slice(0, 3).map(toCandidatePlace),
  }
}

const toCandidatePlace = (p: Destination['places'][number]): CandidatePlace => ({ id: p.id, name: p.name, category: p.category })

/** ISO instant → HH:MM on the start's clock (Europe/Berlin unless given); empty for an empty or broken input. */
export function localTime(iso: string, timeZone = DEFAULT_ZONE): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  return new Intl.DateTimeFormat('de-DE', { timeZone, hour: '2-digit', minute: '2-digit' }).format(t)
}
