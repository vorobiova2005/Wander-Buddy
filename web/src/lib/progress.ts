import { useSyncExternalStore } from 'react'
import type { Coordinates, PlaceCategory, QuestStep } from '../api/types'
import { todayBerlin } from './time'

/**
 * The player's progress - experience, level, visited towns, badges. Kept in this browser (localStorage); with an
 * account it is also kept on the server and merged between devices (lib/sync.ts). A step can be undone: a misclick
 * must not cost or give XP for good.
 */

export type DoneStep = { xp: number; at: string; category?: PlaceCategory }

export type QuestRecord = {
  key: string
  cityId: string
  cityName: string
  center: Coordinates
  date: string
  steps: number
  done: Record<number, DoneStep>
  /** Facts of the trip day the badges need. */
  rainy: boolean
  early: boolean
  /** The plan the ticks belong to (step numbers point into it); kept so a later AI answer cannot reshuffle them. */
  plan?: { title: string; byAi: boolean; steps: QuestStep[] }
  /** The last tick or undo (ISO): of two devices' versions of a quest, the later one wins - an undo too. */
  updatedAt?: string
}

/** "The first 30 days": who the student is (the plan depends on it) - server/src/settling.ts. */
export type SettlingProfile = {
  arrival: string
  semesterStart: string
  citizenship: 'eu' | 'non_eu'
  visaEnd?: string
  erasmus: boolean
}

/**
 * The settling-in steps ticked and the profile. An unticked step keeps its record (`done: false`) with the time:
 * of two devices the later change wins, as for quests.
 */
export type Settling = {
  profile?: SettlingProfile & { updatedAt: string }
  steps: Record<string, { done: boolean; at: string }>
}

/** The countries the app is set up for (D12): Germany as before, then Austria, Latvia and Belgium. */
export const PROFILE_COUNTRIES = ['DE', 'AT', 'LV', 'BE'] as const
export type ProfileCountry = (typeof PROFILE_COUNTRIES)[number]

/**
 * Who the student is and where (D12, the owner's decision 02.12.2026): optional - without it the app is set up for
 * Germany, as before; with it the search, the map and "the first 30 days" are for the given country and city.
 * Kept with the progress, so it follows the account; of two devices the later change wins.
 */
export type StudentProfile = {
  country: ProfileCountry
  /** The study city: the search starts there and the map opens there. */
  city?: { name: string; lat: number; lon: number; country?: string }
  /** The study period, YYYY-MM-DD: "the first 30 days" start on `from`. */
  from?: string
  to?: string
  updatedAt: string
}

export type Progress = {
  v: 1
  since: string | null
  quests: Record<string, QuestRecord>
  settling?: Settling
  profile?: StudentProfile
  /** The highest level already celebrated - a level-up shows once, not again after an undo and redo. */
  best?: number
}

const KEY = 'wb.progress.v1'
const EMPTY: Progress = { v: 1, since: null, quests: {} }

// ---- levels -----------------------------------------------------------------------------------------

/**
 * Level n starts at 25·n·(n−1) XP: 0, 50, 150, 300, 500, 750 … - each level asks 50 XP more than the last, so the
 * first quest (≈ 90 XP) already brings level 2.
 */
export const levelStart = (level: number) => 25 * level * (level - 1)

export const LEVEL_TITLES = ['novice', 'passenger', 'wanderer', 'explorer', 'pathfinder', 'legend'] as const

export function levelOf(xp: number) {
  let level = 1
  while (xp >= levelStart(level + 1)) level++
  const start = levelStart(level)
  const next = levelStart(level + 1)
  return {
    level,
    title: LEVEL_TITLES[Math.min(level, LEVEL_TITLES.length) - 1],
    into: xp - start,
    need: next - start,
  }
}

// ---- derived ----------------------------------------------------------------------------------------

export const totalXp = (p: Progress) =>
  Object.values(p.quests).reduce((sum, q) => sum + Object.values(q.done).reduce((s, d) => s + d.xp, 0), 0)

/**
 * Towns with at least one quest step done, latest first. A town is its name and where it is (to a tenth of a degree),
 * not its id: two towns called "Neuhof" stay two, and one town counts once whatever id a search gave it.
 */
export function visitedTowns(p: Progress) {
  const byCity = new Map<string, { id: string; name: string; center: Coordinates; date: string }>()
  for (const q of Object.values(p.quests)) {
    if (Object.keys(q.done).length === 0) continue
    const town = `${q.cityName}|${q.center.lat.toFixed(1)},${q.center.lon.toFixed(1)}`
    const seen = byCity.get(town)
    if (!seen || seen.date < q.date) byCity.set(town, { id: q.cityId, name: q.cityName, center: q.center, date: q.date })
  }
  return [...byCity.values()].sort((a, b) => b.date.localeCompare(a.date))
}

export const completedQuests = (p: Progress) =>
  Object.values(p.quests).filter((q) => Object.keys(q.done).length === q.steps).length

export const BADGES = [
  'firstTrain',
  'castles',
  'nature',
  'rain',
  'earlyBird',
  'questDone',
  'fiveQuests',
  'threeWeekends',
  'tenTowns',
  'registered',
] as const
export type Badge = (typeof BADGES)[number]

/** Monday-to-Sunday weeks since 1970 (a Thursday): a Saturday and the Sunday after it share a number. */
const weekNumber = (day: string) => Math.floor((Date.parse(`${day}T00:00:00Z`) / 86_400_000 + 3) / 7)

/** Whether some three trips fall on three weeks in a row (a date that is not a day counts for no week). */
function threeWeeksInRow(days: string[]) {
  // NaN would be its own week, the next and the one after: NaN + 1 is NaN again.
  const weeks = new Set(days.map(weekNumber).filter(Number.isFinite))
  return [...weeks].some((w) => weeks.has(w + 1) && weeks.has(w + 2))
}

/**
 * Badges come from what is stored, never stored themselves: an undone step takes its badge back, and two devices
 * cannot disagree about them.
 */
export function earnedBadges(p: Progress): Set<Badge> {
  const quests = Object.values(p.quests)
  const steps = quests.flatMap((q) => Object.values(q.done).map((d) => ({ q, d })))
  const earned = new Set<Badge>()
  if (steps.length > 0) earned.add('firstTrain')
  if (steps.some(({ d }) => d.category === 'historic' || d.category === 'architecture')) earned.add('castles')
  if (steps.some(({ d }) => d.category === 'nature')) earned.add('nature')
  if (steps.some(({ q }) => q.rainy)) earned.add('rain')
  if (steps.some(({ q }) => q.early)) earned.add('earlyBird')
  const completed = completedQuests(p)
  if (completed > 0) earned.add('questDone')
  if (completed >= 5) earned.add('fiveQuests')
  if (threeWeeksInRow(quests.filter((q) => Object.keys(q.done).length > 0).map((q) => q.date))) earned.add('threeWeekends')
  if (visitedTowns(p).length >= 10) earned.add('tenTowns')
  // "The first 30 days": the registration (Anmeldung) - the step most of the rest waits for.
  if (p.settling?.steps.registration?.done) earned.add('registered')
  return earned
}

// ---- gadgets ----------------------------------------------------------------------------------------

/**
 * What Вандер wears from which level on - one new thing per level up to the last title; the wrist gadget he has from
 * the start. Like the badges, derived from the XP, so an undo that drops a level takes the gadget off again.
 */
export const GADGETS = [
  { id: 'compass', level: 2 },
  { id: 'hatScreen', level: 3 },
  { id: 'rocketBoots', level: 4 },
  { id: 'drone', level: 5 },
  { id: 'cape', level: 6 },
] as const
export type Gadget = (typeof GADGETS)[number]['id']

export const gadgetsAt = (level: number): Gadget[] => GADGETS.filter((g) => g.level <= level).map((g) => g.id)

/** The gadget a level brings, if any - for the level-up dialog. */
export const gadgetOfLevel = (level: number): Gadget | undefined => GADGETS.find((g) => g.level === level)?.id

// ---- changes ----------------------------------------------------------------------------------------

export type QuestInfo = Omit<QuestRecord, 'done'>

/** Marks a step done, or undoes it. Pure: returns the new progress. */
export function toggleStep(
  p: Progress,
  info: QuestInfo,
  index: number,
  step: { xp: number; category?: PlaceCategory },
  now: Date = new Date(),
): Progress {
  const old = p.quests[info.key]
  const done = { ...(old?.done ?? {}) }
  if (done[index]) delete done[index]
  else done[index] = { xp: step.xp, at: now.toISOString(), ...(step.category ? { category: step.category } : {}) }
  // The facts of the trip day are fixed by the first tick: a newer forecast or opening the same quest with another
  // departure time must not take a badge away or give one.
  const started = old !== undefined && Object.keys(old.done).length > 0
  const facts = started ? { rainy: old.rainy, early: old.early } : { rainy: info.rainy, early: info.early }
  return {
    ...p,
    since: p.since ?? todayBerlin(now),
    quests: { ...p.quests, [info.key]: { ...info, ...facts, done, updatedAt: now.toISOString() } },
  }
}

/** When a quest was last changed; records from before `updatedAt` - by their latest tick. */
const changedAt = (q: QuestRecord) => q.updatedAt ?? Object.values(q.done).reduce((m, d) => (d.at > m ? d.at : m), '')

/**
 * Two versions of the progress (this browser's and the account's) as one. Quest by quest the later change wins -
 * so an undo on the phone is not brought back by the laptop; quests only one side has are kept. Pure.
 */
export function mergeProgress(server: Progress, local: Progress): Progress {
  const quests = { ...server.quests }
  for (const [key, q] of Object.entries(local.quests)) {
    const theirs = quests[key]
    if (!theirs || changedAt(q) > changedAt(theirs)) quests[key] = q
  }
  const since = [server.since, local.since].filter((s): s is string => s !== null).sort()[0] ?? null
  const best = Math.max(server.best ?? 0, local.best ?? 0)
  const settling = mergeSettling(server.settling, local.settling)
  const profile = !server.profile || (local.profile && local.profile.updatedAt > server.profile.updatedAt) ? local.profile : server.profile
  return { v: 1, since, quests, ...(best > 0 ? { best } : {}), ...(settling ? { settling } : {}), ...(profile ? { profile } : {}) }
}

/** Saves the student's profile (country, city, study period). Pure. */
export function setProfile(p: Progress, profile: Omit<StudentProfile, 'updatedAt'>, now: Date = new Date()): Progress {
  return { ...p, profile: { ...profile, updatedAt: now.toISOString() } }
}

/** The country the app is set up for: the profile's, Germany without one. */
export const profileCountry = (p: Progress): ProfileCountry => p.profile?.country ?? 'DE'

function mergeSettling(a: Settling | undefined, b: Settling | undefined): Settling | undefined {
  if (!a || !b) return a ?? b
  const steps = { ...a.steps }
  for (const [id, s] of Object.entries(b.steps)) if (!steps[id] || s.at > steps[id].at) steps[id] = s
  const profile = !a.profile || (b.profile && b.profile.updatedAt > a.profile.updatedAt) ? b.profile : a.profile
  return { ...(profile ? { profile } : {}), steps }
}

/** Saves who the student is; the plan is built from it. */
export function setSettlingProfile(p: Progress, profile: SettlingProfile, now: Date = new Date()): Progress {
  const settling = p.settling ?? { steps: {} }
  return { ...p, settling: { ...settling, profile: { ...profile, updatedAt: now.toISOString() } } }
}

/** Ticks a settling-in step, or takes the tick back. Pure. */
export function toggleSettlingStep(p: Progress, id: string, now: Date = new Date()): Progress {
  const settling = p.settling ?? { steps: {} }
  const done = !settling.steps[id]?.done
  return { ...p, settling: { ...settling, steps: { ...settling.steps, [id]: { done, at: now.toISOString() } } } }
}

const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/
/** A real day ("2026-02-30" is not): the server refuses the plan of a profile with a day that does not exist. */
const isDay = (d: unknown): d is string => isText(d) && DATE_TEXT.test(d) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d

/** The stored profile made safe: an unknown country drops it; a broken city or day drops only that field. */
function cleanProfile(x: unknown): StudentProfile | undefined {
  if (!isObject(x) || !PROFILE_COUNTRIES.includes(x.country as ProfileCountry) || !isText(x.updatedAt)) return undefined
  const c = x.city
  const city =
    isObject(c) && isText(c.name) && isNumber(c.lat) && isNumber(c.lon) && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180
      ? { name: c.name, lat: c.lat, lon: c.lon, ...(isText(c.country) && /^[A-Z]{2}$/.test(c.country) ? { country: c.country } : {}) }
      : undefined
  const from = isDay(x.from) ? x.from : undefined
  const to = isDay(x.to) && (!from || x.to >= from) ? x.to : undefined
  return { country: x.country as ProfileCountry, ...(city ? { city } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), updatedAt: x.updatedAt }
}

/** The stored settling made safe: a broken profile or step is dropped. */
function cleanSettling(x: unknown): Settling | undefined {
  if (!isObject(x) || !isObject(x.steps)) return undefined
  const steps: Settling['steps'] = {}
  for (const [id, s] of Object.entries(x.steps)) {
    if (isObject(s) && typeof s.done === 'boolean' && isText(s.at)) steps[id] = { done: s.done, at: s.at }
  }
  const p = x.profile
  const profile =
    isObject(p) && isDay(p.arrival) && isDay(p.semesterStart) &&
    (p.citizenship === 'eu' || p.citizenship === 'non_eu') && typeof p.erasmus === 'boolean' && isText(p.updatedAt) &&
    (p.visaEnd === undefined || isDay(p.visaEnd))
      ? {
          arrival: p.arrival,
          semesterStart: p.semesterStart,
          citizenship: p.citizenship as SettlingProfile['citizenship'],
          erasmus: p.erasmus,
          updatedAt: p.updatedAt,
          ...(isText(p.visaEnd) ? { visaEnd: p.visaEnd } : {}),
        }
      : undefined
  return { ...(profile ? { profile } : {}), steps }
}

/** Do two progresses hold the same (to skip a save that would change nothing)? */
export const sameProgress = (a: Progress, b: Progress) => JSON.stringify(a) === JSON.stringify(b)

// ---- storage ----------------------------------------------------------------------------------------

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isText = (x: unknown): x is string => typeof x === 'string'
const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** One stored quest, or null when it is broken (edited by hand, cut off, an old format): it is dropped, not trusted. */
function cleanQuest(key: string, x: unknown): QuestRecord | null {
  if (!isObject(x) || !isText(x.cityId) || !isText(x.cityName) || !isText(x.date)) return null
  if (!Number.isInteger(x.steps) || (x.steps as number) < 0) return null
  const steps = x.steps as number
  if (!isObject(x.center) || !isNumber(x.center.lat) || !isNumber(x.center.lon) || !isObject(x.done)) return null
  const done: Record<number, DoneStep> = {}
  for (const [i, d] of Object.entries(x.done)) {
    const n = Number(i)
    // Only real step numbers: a tick on step 7 of a 3-step quest would count XP for nothing.
    if (!Number.isInteger(n) || n < 0 || n >= steps) continue
    if (!isObject(d) || !isNumber(d.xp) || d.xp < 0 || d.xp > 1000 || !isText(d.at)) continue
    done[n] = { xp: d.xp, at: d.at, ...(isText(d.category) ? { category: d.category as PlaceCategory } : {}) }
  }
  const isStep = (s: unknown): s is QuestStep =>
    isObject(s) && isText(s.time) && isText(s.title) && isText(s.description) && isNumber(s.xp) &&
    (s.placeId === undefined || isText(s.placeId)) &&
    (s.food === undefined || (isObject(s.food) && isNumber(s.food.lat) && isNumber(s.food.lon)))
  // A plan with a single broken step is not used: the ticks point into it by number.
  const plan =
    isObject(x.plan) && isText(x.plan.title) && Array.isArray(x.plan.steps) && x.plan.steps.length > 0 && x.plan.steps.every(isStep)
      ? { title: x.plan.title, byAi: x.plan.byAi === true, steps: x.plan.steps }
      : undefined
  return {
    key,
    cityId: x.cityId,
    cityName: x.cityName,
    center: { lat: x.center.lat, lon: x.center.lon },
    date: x.date,
    steps,
    done,
    rainy: x.rainy === true,
    early: x.early === true,
    ...(plan ? { plan } : {}),
    ...(isText(x.updatedAt) ? { updatedAt: x.updatedAt } : {}),
  }
}

/** The stored progress made safe to use: the screens can trust every field. Exported for tests. */
export function cleanProgress(x: unknown): Progress {
  if (!isObject(x) || x.v !== 1 || !isObject(x.quests)) return EMPTY
  const settling = cleanSettling(x.settling)
  const profile = cleanProfile(x.profile)
  const quests: Record<string, QuestRecord> = {}
  for (const [key, q] of Object.entries(x.quests)) {
    const clean = cleanQuest(key, q)
    if (clean) quests[key] = clean
  }
  return {
    v: 1,
    since: isText(x.since) ? x.since : null,
    quests,
    ...(isNumber(x.best) ? { best: x.best } : {}),
    ...(settling ? { settling } : {}),
    ...(profile ? { profile } : {}),
  }
}

function read(): Progress {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? cleanProgress(JSON.parse(raw)) : EMPTY
  } catch {
    return EMPTY // private mode, blocked storage or a broken value: start fresh rather than crash
  }
}

/** False when the browser keeps nothing (private mode, storage blocked or full): the progress ends with the visit. */
let stored = true
export const progressIsStored = () => stored

/**
 * Start over: the way out of a progress that breaks the app (the error screen offers it). Signed in, the empty
 * progress is saved to the account too - otherwise the next visit would merge the broken one back.
 */
export function resetProgress() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // nothing stored anyway
  }
  current = EMPTY
  listeners.forEach((l) => l())
  localChanges.forEach((l) => l(EMPTY))
}

let current: Progress | null = null
const listeners = new Set<() => void>()

function snapshot(): Progress {
  current ??= read()
  return current
}

/** Who wants to hear of the player's own changes (not of ones that came from the account): the sync. */
const localChanges = new Set<(p: Progress) => void>()
export function onLocalChange(listener: (p: Progress) => void) {
  localChanges.add(listener)
  return () => void localChanges.delete(listener)
}

export const currentProgress = (): Progress => snapshot()

/** Keeps the progress. `fromAccount`: it came from the server - not sent back. */
export function saveProgress(next: Progress, fromAccount = false) {
  current = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
    stored = true
  } catch {
    // Storage full or blocked: the progress lives on for this visit - and the screens say so.
    stored = false
  }
  listeners.forEach((l) => l())
  if (!fromAccount) localChanges.forEach((l) => l(next))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  // Another tab changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      current = read()
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useProgress(): Progress {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY)
}

/** For tests: forget the in-memory copy so the next read goes to localStorage. */
export function resetProgressCache() {
  current = null
}
