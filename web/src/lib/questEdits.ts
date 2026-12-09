import { sightsFor } from './quest'

/**
 * What the traveller changed in a quest before the first tick (D14d, D14g): how many places to see, which ones were
 * taken off, which spare ones were put in. Kept in this browser, one entry per quest (date and town).
 */
export type QuestEdits = {
  /** Places to see; null - as the hours (or the plan) say. */
  sights: number | null
  removed: string[]
  added: string[]
  /** The hours of the search the number was set for: other hours chosen later - the number is theirs again. */
  hours?: number | null
}

const KEY = 'wb.questEdits'
/** Old entries go first past this many: a quest of last month is not needed. */
const KEEP = 30

export const NO_EDITS: QuestEdits = { sights: null, removed: [], added: [] }

/** The places the hours give; no hours - null (the plan's own number). */
const fromHours = (hours: number | null | undefined) => (hours == null ? null : sightsFor(hours))

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function readAll(): Record<string, QuestEdits> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Partial<QuestEdits>>
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return Object.fromEntries(
      Object.entries(raw).map(([k, e]) => [
        k,
        {
          sights: Number.isInteger(e?.sights) && (e.sights as number) >= 0 ? (e.sights as number) : null,
          removed: ids(e?.removed),
          added: ids(e?.added),
          hours: Number.isInteger(e?.hours) ? (e.hours as number) : null,
        },
      ]),
    )
  } catch {
    return {}
  }
}

/**
 * The changes kept for this quest, for the hours of this search: a number of places set for other hours is dropped
 * (the student chose 10 hours now - the 10 hours decide), the places taken off and put in stay.
 */
export function loadQuestEdits(quest: string, hours: number | null = null): QuestEdits | null {
  const kept = readAll()[quest]
  if (!kept) return null
  return (kept.hours ?? null) === hours ? kept : { ...kept, sights: null, hours }
}

export function saveQuestEdits(quest: string, edits: QuestEdits): void {
  const all = readAll()
  delete all[quest]
  const empty = edits.removed.length === 0 && edits.added.length === 0 && (edits.sights === null || edits.sights === fromHours(edits.hours))
  const kept = Object.entries(empty ? all : { ...all, [quest]: edits }).slice(-KEEP)
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch {
    // not kept - the quest still works
  }
}

/** One place off: the quest gets shorter. */
export const removeSight = (e: QuestEdits, id: string, shown: number): QuestEdits => ({
  ...e,
  sights: Math.max(0, shown - 1),
  removed: [...new Set([...e.removed, id])],
  added: e.added.filter((x) => x !== id),
})

/** Another place instead of this one: the same number, the named spare one comes in. */
export const replaceSight = (e: QuestEdits, id: string, withId: string, shown: number): QuestEdits => ({
  ...e,
  sights: shown,
  removed: [...new Set([...e.removed.filter((x) => x !== withId), id])],
  added: [...e.added.filter((x) => x !== id && x !== withId), withId],
})

/** A chosen spare place in: one more. */
export const addSight = (e: QuestEdits, id: string, shown: number): QuestEdits => ({
  ...e,
  sights: shown + 1,
  removed: e.removed.filter((x) => x !== id),
  added: [...e.added.filter((x) => x !== id), id],
})
