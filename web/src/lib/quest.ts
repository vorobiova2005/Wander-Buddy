import type { Destination, Place, PlaceCategory, Quest, QuestStep, Verdict } from '../api/types'
import { addMinutes, localTime } from './time'
import { bestFirst } from './places'
import { likes, sightsByInterest, type Interest } from './interests'
import { walkBetween, walkOrder } from './walk'

/** Words the generated quest is made of - from i18n, so this module stays free of UI strings. */
export type QuestWords = {
  title: (city: string) => string
  arrival: { title: string; description: (station: string) => string }
  place: (category: PlaceCategory) => string
  food: { title: string; description: string }
  back: { title: string; description: (origin: string) => string }
}

/**
 * The quest for a town: the AI's plan when the verdict made one for this town; otherwise a plan built from the
 * town's places - the user always gets a quest, with or without the AI.
 */
export function questFor(city: Destination, verdict: Verdict | null, origin: string, words: QuestWords, zone?: string): Quest & { byAi: boolean } {
  if (verdict && verdict.quest.cityId === city.id) return { ...verdict.quest, byAi: true }
  return { ...generatedQuest(city, origin, words, zone), byAi: false }
}

export function generatedQuest(city: Destination, origin: string, w: QuestWords, zone?: string): Quest {
  const sights = city.places.filter((p) => p.category !== 'food').sort(bestFirst).slice(0, 3)
  const cafe = city.places.find((p) => p.category === 'food')
  // the quest starts on arrival, on the clock of the trip (Riga's for a search from Riga)
  const start = localTime(city.arrival, zone) || '10:00'
  const steps: QuestStep[] = [{ time: start, title: w.arrival.title, description: w.arrival.description(city.station.name), xp: 10 }]
  let time = addMinutes(start, 15)
  sights.forEach((p, i) => {
    steps.push({ time, title: p.name, placeId: p.id, description: w.place(p.category), xp: 10 + 5 * Math.max(1, p.rating) })
    time = addMinutes(time, 75)
    if (i === 1) {
      steps.push({ time, title: cafe?.name ?? w.food.title, ...(cafe ? { placeId: cafe.id } : {}), description: w.food.description, xp: 10 })
      time = addMinutes(time, 60)
    }
  })
  if (sights.length < 2) {
    steps.push({ time, title: cafe?.name ?? w.food.title, ...(cafe ? { placeId: cafe.id } : {}), description: w.food.description, xp: 10 })
    time = addMinutes(time, 60)
  }
  steps.push({ time, title: w.back.title, description: w.back.description(origin), xp: 10 })
  return { cityId: city.id, title: w.title(city.name), steps }
}

const FOOD_WORDS = /обід|кав|перекус|ланч|кафе|пекарн|смакол|їж/i

/** A lunch or coffee step - Вандер gets hungry before it. */
export function isFoodStep(step: QuestStep, places: Place[]): boolean {
  if (step.food) return true
  const place = step.placeId ? places.find((p) => p.id === step.placeId) : undefined
  return place?.category === 'food' || FOOD_WORDS.test(step.title)
}

/** The town with the lunch places its quest steps carry (D14h) among its own places: the map, the steps and the walk
 * know them, also after the first tick and a reload. */
export function withStepPlaces(city: Destination, quest: Quest | null): Destination {
  const extra: Place[] = (quest?.steps ?? []).flatMap((s) =>
    s.food && s.placeId && !city.places.some((p) => p.id === s.placeId)
      ? [{ id: s.placeId, name: s.title, category: 'food' as const, rating: 0, distance: 0, lat: s.food.lat, lon: s.food.lon }]
      : [],
  )
  return extra.length ? { ...city, places: [...city.places, ...extra] } : city
}

/** Hours to spend in a town (D14d): 6 by default - the three places of before. */
export const QUEST_HOURS = { min: 2, max: 10, default: 6 }

/** Places for the hours in a town: about an hour and a half a place, an hour for lunch (2 h → 1, 6 h → 3, 10 h → 6). */
export function sightsFor(hours: number = QUEST_HOURS.default): number {
  return Math.min(7, Math.max(1, Math.round((hours - 1) / 1.5)))
}

const isSight = (step: QuestStep, places: Place[]) => {
  const place = step.placeId ? places.find((p) => p.id === step.placeId) : undefined
  return place !== undefined && place.category !== 'food'
}

/**
 * The quest with as many places to see as asked - the AI's or ours: the last ones (the least famous) go when there
 * are too many; the
 * town's best places not in it yet come before the way back when there are too few (as many as the town has).
 * With interests (D14e) the places of other kinds go first, when the town has places of the liked kinds, and the
 * liked kinds come first among the added ones.
 */
export function fitQuest<Q extends Quest>(
  quest: Q,
  city: Destination,
  sights: number,
  w: QuestWords,
  interests: readonly Interest[] = [],
  edits: { removed: string[]; added: string[] } = { removed: [], added: [] },
): Q {
  const placeOf = (s: QuestStep) => city.places.find((p) => p.id === s.placeId)
  const anyLiked = city.places.some((p) => p.category !== 'food' && likes(p, interests))
  const removed = new Set(edits.removed)
  const chosen = (s: QuestStep) => s.placeId !== undefined && edits.added.includes(s.placeId)
  // the places taken off (D14g) go; with interests, the places of other kinds too
  let steps = quest.steps.filter(
    (s) => !isSight(s, city.places) || (!removed.has(s.placeId!) && (!anyLiked || chosen(s) || likes(placeOf(s)!, interests))),
  )
  // too many: the last places to see go - the ones the traveller put in last of all
  let count = steps.filter((s) => isSight(s, city.places)).length
  for (const keepChosen of [true, false]) {
    for (let i = steps.length - 1; i >= 0 && count > sights; i--) {
      if (isSight(steps[i], city.places) && !(keepChosen && chosen(steps[i]))) {
        steps.splice(i, 1)
        count--
      }
    }
  }
  // too few: the ones the traveller put in, then the best places left, before the way back (a last step without a place)
  const inQuest = new Set(steps.map((s) => s.placeId).filter(Boolean))
  const picked = edits.added.flatMap((id) => city.places.find((p) => p.id === id && p.category !== 'food') ?? [])
  const left = [...picked, ...sightsByInterest(city.places, interests).filter((p) => !edits.added.includes(p.id))].filter(
    (p) => !inQuest.has(p.id) && !removed.has(p.id),
  )
  const back = steps.length > 1 && !steps[steps.length - 1].placeId ? steps.pop() : undefined
  for (const p of left.slice(0, Math.max(0, sights - count))) {
    const time = addMinutes(steps[steps.length - 1]?.time ?? '10:00', 75)
    steps.push({ time, title: p.name, placeId: p.id, description: w.place(p.category), xp: 10 + 5 * Math.max(1, p.rating) })
  }
  if (back) {
    const after = addMinutes(steps[steps.length - 1].time, 75)
    steps = [...steps, { ...back, time: back.time > after ? back.time : after }]
  }
  return { ...quest, steps }
}

/**
 * The places to see in the order of one walk from the station (D14f): they swap places among the sight steps; lunch
 * and the other steps stay where they are. Each step keeps its own length (the AI gives a museum two hours and a
 * fountain half an hour), and the times are counted again from the first step.
 */
export function walkQuest<Q extends Quest>(quest: Q, city: Destination): Q {
  const slots = quest.steps.flatMap((s, i) => (isSight(s, city.places) ? [i] : []))
  const at = slots.map((i) => ({ i, ...city.places.find((p) => p.id === quest.steps[i].placeId)! }))
  const walk = walkOrder(city.station, at)
  if (walk.every((w, k) => w.i === slots[k])) return quest
  const lengths = quest.steps.map((s, i) => (i + 1 < quest.steps.length ? minutesBetween(s.time, quest.steps[i + 1].time) : 0))
  const order = quest.steps.map((_, i) => i)
  slots.forEach((slot, k) => {
    order[slot] = walk[k].i
  })
  let time = quest.steps[0].time
  const steps = order.map((from) => {
    const step = { ...quest.steps[from], time }
    time = addMinutes(time, lengths[from])
    return step
  })
  return { ...quest, steps }
}

/** Minutes from one HH:MM to a later one; 0 when the second is not later. */
const minutesBetween = (a: string, b: string) => {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
  return Math.max(0, m(b) - m(a))
}

/**
 * The walk from each step to the next step with a place (the arrival - from the station); undefined where no place
 * follows.
 */
export function walksAfter(quest: Quest, city: Destination): ({ metres: number; minutes: number } | undefined)[] {
  const pointOf = (i: number) => {
    const place = quest.steps[i].placeId ? city.places.find((p) => p.id === quest.steps[i].placeId) : undefined
    return place ?? (i === 0 ? city.station : undefined)
  }
  return quest.steps.map((_, i) => {
    const from = pointOf(i)
    if (!from) return undefined
    for (let j = i + 1; j < quest.steps.length; j++) {
      const to = quest.steps[j].placeId ? city.places.find((p) => p.id === quest.steps[j].placeId) : undefined
      if (to) return walkBetween(from, to)
    }
    return undefined
  })
}

/** The town's places to see not in the quest, best first for this traveller: what can be put in (D14g). */
export const spareSights = (quest: Quest, city: Destination, interests: readonly Interest[] = []) => {
  const inQuest = new Set(quest.steps.map((s) => s.placeId))
  return sightsByInterest(city.places, interests).filter((p) => !inQuest.has(p.id))
}

/** How many places to see the quest has. */
export const sightsIn = (quest: Quest, city: Destination) => quest.steps.filter((s) => isSight(s, city.places)).length

/** Has the town a place to see the quest does not hold yet ("+ Ще місце" can add it)? */
export const canAddSight = (quest: Quest, city: Destination) =>
  city.places.some((p) => p.category !== 'food' && !quest.steps.some((s) => s.placeId === p.id))

/** One quest per town and day. */
export const questKey = (date: string, cityId: string) => `${date}|${cityId}`
