import type { Destination, Place, PlaceCategory, Quest, QuestStep, Verdict } from '../api/types'
import { addMinutes, localTime } from './time'
import { bestFirst } from './places'
import { likes, sightsByInterest, type Interest } from './interests'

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
  const place = step.placeId ? places.find((p) => p.id === step.placeId) : undefined
  return place?.category === 'food' || FOOD_WORDS.test(step.title)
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
 * The quest with as many places to see as asked - the AI's or ours: the last ones go when there are too many; the
 * town's best places not in it yet come before the way back when there are too few (as many as the town has).
 * With interests (D14e) the places of other kinds go first, when the town has places of the liked kinds, and the
 * liked kinds come first among the added ones.
 */
export function fitQuest<Q extends Quest>(quest: Q, city: Destination, sights: number, w: QuestWords, interests: readonly Interest[] = []): Q {
  const placeOf = (s: QuestStep) => city.places.find((p) => p.id === s.placeId)
  const anyLiked = city.places.some((p) => p.category !== 'food' && likes(p, interests))
  let steps = quest.steps.filter((s) => !anyLiked || !isSight(s, city.places) || likes(placeOf(s)!, interests))
  // too many: the last places to see go
  let count = steps.filter((s) => isSight(s, city.places)).length
  for (let i = steps.length - 1; i >= 0 && count > sights; i--) {
    if (isSight(steps[i], city.places)) {
      steps.splice(i, 1)
      count--
    }
  }
  // too few: the best places left, before the way back (a last step without a place)
  const inQuest = new Set(steps.map((s) => s.placeId).filter(Boolean))
  const left = sightsByInterest(city.places, interests).filter((p) => !inQuest.has(p.id))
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

/** How many places to see the quest has. */
export const sightsIn = (quest: Quest, city: Destination) => quest.steps.filter((s) => isSight(s, city.places)).length

/** Has the town a place to see the quest does not hold yet ("+ Ще місце" can add it)? */
export const canAddSight = (quest: Quest, city: Destination) =>
  city.places.some((p) => p.category !== 'food' && !quest.steps.some((s) => s.placeId === p.id))

/** One quest per town and day. */
export const questKey = (date: string, cityId: string) => `${date}|${cityId}`
