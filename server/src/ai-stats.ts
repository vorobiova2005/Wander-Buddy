import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AiStatus } from './verdict.js'

/**
 * A log of every verdict the server asked the AI for: how many tries, what was wrong with each, the outcome.
 * It answers the diploma's research question - what share of the AI's answers the server has to reject, and why.
 * One JSON line per verdict in the state folder (a Docker volume in production); read back by /api/admin/ai-stats.
 */
export type AiStatsEntry = {
  /** What was asked: a trip verdict (absent - the older lines), the week plan of "the first 30 days" or a day plan of "Travel Europe". */
  kind?: 'verdict' | 'week' | 'trip'
  /** The language the AI was asked to write in (absent - the older lines, Ukrainian). */
  lang?: 'uk' | 'en'
  at: string
  provider: string | null
  model: string | null
  /**
   * The typed origin's town; `(location)` for a user's own location - neither its coordinates nor its town.
   * For a trip (`kind: "trip"`): the countries of the chosen cities ("CZ → AT") - never the traveller's home.
   */
  origin: string
  date: string
  departure: string
  maxMinutes: number
  /** Verdicts only (D12): regional transport (Germany) or every train and coach (Austria) - another prompt, another series. */
  transport?: 'regional' | 'all'
  candidates: number
  status: AiStatus
  /** The problems of each answer the AI gave, in order; an empty list = that answer was accepted. */
  tries: string[][]
  /** Things noticed in an accepted verdict that do not reject it (yet) - to be judged by hand first. */
  flags: string[]
  ms: number
}

export interface AiStatsRecorder {
  record(entry: AiStatsEntry): void
}

/** Problem text → a stable reason code, so the reasons can be counted. Unknown text → `other`. */
const REASONS: [RegExp, string][] = [
  [/not JSON/, 'not_json'],
  [/unknown city id/, 'unknown_city'],
  [/the same city twice/, 'duplicate_city'],
  [/first of top/, 'quest_city'],
  [/is not a place of/, 'foreign_place'],
  [/time order/, 'time_order'],
  [/before the arrival/, 'before_arrival'],
  [/must fit into/, 'too_long'],
  [/an id in the text/, 'id_in_text'],
  [/not Ukrainian/, 'not_ukrainian'],
  [/not English/, 'not_english'],
  [/temperature/, 'temperature'],
  [/did not answer in time/, 'timeout'],
  // The week plans of "the first 30 days" (kind: "week").
  [/unknown step id/, 'unknown_step'],
  [/is already done/, 'done_step'],
  [/is planned twice/, 'duplicate_step'],
  [/which it needs|neither done nor planned/, 'needs_order'],
  [/after its deadline/, 'deadline'],
  [/is due by .* but is not planned/, 'missing_step'],
  [/not a day of this week|days must be in order/, 'bad_day'],
  // The day plans of "Travel Europe" (kind: "trip"); "is not a place of city" is caught by foreign_place above.
  [/is in city/, 'wrong_city'],
  [/days of the trip in order|exactly \d+ days/, 'bad_day'],
  [/at most \d+ places/, 'too_many_places'],
  [/is in the plan twice/, 'duplicate_place'],
  [/^(\(root\)|[\w.]+): /, 'schema'],
]

export function reasonOf(problem: string): string {
  return REASONS.find(([re]) => re.test(problem))?.[1] ?? 'other'
}

export type AiStatsSummary = {
  from: string
  verdicts: number
  byStatus: Record<string, number>
  /** Answers the AI gave (a verdict may take two) and how many of them the server rejected. */
  answers: number
  rejectedAnswers: number
  rejectedShare: number | null
  acceptedFirstTry: number
  acceptedSecondTry: number
  reasons: Record<string, number>
  flags: Record<string, number>
  /** The latest verdicts that were not accepted on the first try, or carry a flag - for reading by hand. */
  recent: AiStatsEntry[]
}

const count = (keys: string[]) => keys.reduce<Record<string, number>>((acc, k) => ((acc[k] = (acc[k] ?? 0) + 1), acc), {})

export function summarize(entries: AiStatsEntry[], from: string, recent = 20): AiStatsSummary {
  const answered = entries.flatMap((e) => e.tries)
  const rejected = answered.filter((t) => t.length > 0)
  return {
    from,
    verdicts: entries.length,
    byStatus: count(entries.map((e) => e.status)),
    answers: answered.length,
    rejectedAnswers: rejected.length,
    rejectedShare: answered.length ? Math.round((rejected.length / answered.length) * 1000) / 1000 : null,
    acceptedFirstTry: entries.filter((e) => e.status === 'ok' && e.tries.length === 1).length,
    acceptedSecondTry: entries.filter((e) => e.status === 'ok' && e.tries.length === 2).length,
    // A reason counts once per answer, however many fields it hit.
    reasons: count(rejected.flatMap((t) => [...new Set(t.map(reasonOf))])),
    flags: count(entries.flatMap((e) => [...new Set(e.flags.map((f) => f.split(':')[0]))])),
    recent: entries
      .filter((e) => e.tries.length > 0 && (e.status !== 'ok' || e.tries.length > 1 || e.flags.length > 0))
      .slice(-recent)
      .reverse(),
  }
}

export class AiStatsLog implements AiStatsRecorder {
  constructor(private readonly file: string) {}

  record(entry: AiStatsEntry): void {
    // The log is for research: a full disk must never cost a user the verdict.
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      appendFileSync(this.file, JSON.stringify(entry) + '\n')
    } catch (err) {
      console.warn(`AI stats: not recorded: ${(err as Error).message}`)
    }
  }

  /** Entries at or after `from` (ISO); broken lines are skipped. */
  read(from: string): AiStatsEntry[] {
    if (!existsSync(this.file)) return []
    return readFileSync(this.file, 'utf8')
      .split('\n')
      .flatMap((line) => {
        if (!line.trim()) return []
        try {
          const e = JSON.parse(line) as AiStatsEntry
          return e.at >= from ? [e] : []
        } catch {
          return []
        }
      })
  }
}
