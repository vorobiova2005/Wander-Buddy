import { describe, expect, it } from 'vitest'
import type { Destination, Place } from '../api/types'
import { bahnSearchUrl, timetableLinks } from './bahn'
import { mapsUrl } from './maps'
import { chooseMood, pickLine } from './mood'
import { BADGES, GADGETS, earnedBadges, gadgetOfLevel, gadgetsAt, levelOf, levelStart, toggleStep, totalXp, visitedTowns, type Progress, type QuestInfo } from './progress'
import { WANDER_ART, wearing, type WanderMood } from '../components/wanderArt'
import uk from '../i18n/locales/uk.json'
import { canAddSight, fitQuest, generatedQuest, isFoodStep, questFor, sightsFor, sightsIn, spareSights, walkQuest, walksAfter, withStepPlaces, type QuestWords } from './quest'
import { addSight, loadQuestEdits, NO_EDITS, removeSight, replaceSight, saveQuestEdits, type QuestEdits } from './questEdits'
import { readInterests, toggleInterest } from './interests'
import { lunchPoint, withLunch } from './lunch'
import { readSearch } from './route'
import { searchParams } from '../api/client'
import { parseRoute, routeUrl } from './router'
import { addMinutes, shortDay, todayBerlin, weekendDays } from './time'
import { weatherKind } from './weather'

describe('time', () => {
  it('offers this weekend; on Saturday today and tomorrow, on Sunday today and the next Saturday', () => {
    expect(weekendDays('2026-11-17')).toEqual(['2026-11-21', '2026-11-22']) // Tuesday
    expect(weekendDays('2026-11-21')).toEqual(['2026-11-21', '2026-11-22']) // Saturday
    expect(weekendDays('2026-11-22')).toEqual(['2026-11-22', '2026-11-28']) // Sunday
  })

  it('takes today in Berlin, not on the device', () => {
    expect(todayBerlin(new Date('2026-11-21T23:30:00Z'))).toBe('2026-11-22') // 00:30 in Berlin
  })

  it('writes short days in Ukrainian and keeps times within the day', () => {
    expect(shortDay('2026-11-21')).toBe('сб 21.11')
    expect(addMinutes('09:35', 75)).toBe('10:50')
    expect(addMinutes('23:30', 90)).toBe('23:59')
  })
})

describe('weather', () => {
  it('turns WMO codes into words', () => {
    expect(weatherKind(0).key).toBe('clear')
    expect(weatherKind(61).key).toBe('rain')
    expect(weatherKind(95).key).toBe('storm')
  })
})

describe('levels', () => {
  it('starts level n at 25·n·(n−1) XP, so the first quest brings level 2', () => {
    expect([1, 2, 3, 4, 5].map(levelStart)).toEqual([0, 50, 150, 300, 500])
    expect(levelOf(0)).toMatchObject({ level: 1, title: 'novice', into: 0, need: 50 })
    expect(levelOf(65)).toMatchObject({ level: 2, title: 'passenger', into: 15, need: 100 })
    expect(levelOf(10_000).title).toBe('legend')
  })
})

const info = (over: Partial<QuestInfo> = {}): QuestInfo => ({
  key: '2026-11-21|hunfeld',
  cityId: 'hunfeld',
  cityName: 'Hünfeld',
  center: { lat: 50.67, lon: 9.77 },
  date: '2026-11-21',
  steps: 2,
  rainy: false,
  early: false,
  ...over,
})
const empty: Progress = { v: 1, since: null, quests: {} }

describe('progress', () => {
  it('adds and takes back XP, and remembers since when', () => {
    const now = new Date('2026-11-21T10:00:00Z')
    let p = toggleStep(empty, info(), 0, { xp: 10 }, now)
    p = toggleStep(p, info(), 1, { xp: 20, category: 'museum' }, now)
    expect(totalXp(p)).toBe(30)
    expect(p.since).toBe('2026-11-21')
    p = toggleStep(p, info(), 1, { xp: 20 }, now)
    expect(totalXp(p)).toBe(10)
  })

  it('counts a town as visited after one step, once', () => {
    let p = toggleStep(empty, info(), 0, { xp: 10 })
    p = toggleStep(p, info({ key: '2026-11-28|hunfeld', date: '2026-11-28' }), 0, { xp: 10 })
    expect(visitedTowns(p).map((t) => t.id)).toEqual(['hunfeld'])
  })

  it('gives badges for what was done', () => {
    let p = toggleStep(empty, info({ rainy: true }), 0, { xp: 10, category: 'historic' })
    expect([...earnedBadges(p)].sort()).toEqual(['castles', 'firstTrain', 'rain'])
    p = toggleStep(p, info({ rainy: true }), 1, { xp: 10 })
    expect(earnedBadges(p).has('questDone')).toBe(true)
    expect(earnedBadges(p).has('earlyBird')).toBe(false)
  })

  /** One step done in each of these quests, on these days (rainy/early off). */
  const trips = (...days: string[]) =>
    days.reduce((p, date, i) => toggleStep(p, info({ key: `${date}|t${i}`, cityId: `t${i}`, date, steps: 1 }), 0, { xp: 10 }), empty)

  it('counts three weekends only when the weeks follow each other', () => {
    // Saturday, the next Sunday (week 2), the Saturday after (week 3).
    expect(earnedBadges(trips('2026-11-21', '2026-11-29', '2026-12-05')).has('threeWeekends')).toBe(true)
    // Two trips in one week do not make two weeks; a gap breaks the row.
    expect(earnedBadges(trips('2026-11-21', '2026-11-22', '2026-11-28')).has('threeWeekends')).toBe(false)
    expect(earnedBadges(trips('2026-11-21', '2026-11-28', '2026-12-12')).has('threeWeekends')).toBe(false)
    // Across the new year: Monday-to-Sunday weeks, not calendar weeks of a year.
    expect(earnedBadges(trips('2026-12-26', '2027-01-02', '2027-01-09')).has('threeWeekends')).toBe(true)
    // A broken date is no week at all - not three of them.
    expect(earnedBadges(trips('oops')).has('threeWeekends')).toBe(false)
  })

  it('gives five quests, nature and the registration their badges - and takes them back on an undo', () => {
    const five = trips('2026-10-03', '2026-10-17', '2026-10-31', '2026-11-14', '2026-11-28')
    expect(earnedBadges(five).has('fiveQuests')).toBe(true)
    const four = toggleStep(five, info({ key: '2026-11-28|t4', cityId: 't4', date: '2026-11-28', steps: 1 }), 0, { xp: 10 })
    expect(earnedBadges(four).has('fiveQuests')).toBe(false)

    expect(earnedBadges(toggleStep(empty, info(), 0, { xp: 10, category: 'nature' })).has('nature')).toBe(true)
    expect(earnedBadges(toggleStep(empty, info(), 0, { xp: 10, category: 'museum' })).has('nature')).toBe(false)

    const at = '2026-11-24T10:00:00Z'
    expect(earnedBadges({ ...empty, settling: { steps: { registration: { done: true, at } } } }).has('registered')).toBe(true)
    expect(earnedBadges({ ...empty, settling: { steps: { registration: { done: false, at } } } }).has('registered')).toBe(false)
    expect(earnedBadges({ ...empty, settling: { steps: { 'sim-card': { done: true, at } } } }).size).toBe(0)
  })

  it('has a name and a hint for every badge, a name and a text for every gadget', () => {
    for (const b of BADGES) expect(Object.keys(uk.progress.badge[b])).toEqual(['name', 'hint'])
    for (const g of GADGETS) expect(Object.keys(uk.progress.gadget[g.id])).toEqual(['name', 'text'])
  })
})

describe('gadgets', () => {
  it('gives one gadget per level from 2 to 6 and keeps them', () => {
    expect(gadgetsAt(1)).toEqual([])
    expect(gadgetsAt(2)).toEqual(['compass'])
    expect(gadgetsAt(4)).toEqual(['compass', 'hatScreen', 'rocketBoots'])
    expect(gadgetsAt(9)).toEqual(GADGETS.map((g) => g.id))
    expect([1, 2, 6, 7].map(gadgetOfLevel)).toEqual([undefined, 'compass', 'cape', undefined])
    // From the XP: the first finished quest (~90 XP) already brings the compass.
    expect(gadgetsAt(levelOf(90).level)).toEqual(['compass'])
  })

  it('puts every gadget on every mood', () => {
    for (const mood of Object.keys(WANDER_ART) as WanderMood[]) {
      const bare = wearing(mood, [])
      expect(bare).toBe(WANDER_ART[mood])
      let last = bare.length
      for (const g of GADGETS) {
        const worn = wearing(mood, GADGETS.filter((x) => x.level <= g.level).map((x) => x.id))
        expect(worn.length, `${mood} + ${g.id}`).toBeGreaterThan(last)
        last = worn.length
      }
    }
  })
})

describe('mood', () => {
  const rain = { date: '', code: 61, tempMax: 8, tempMin: 2, precipitationProbability: 70, precipitationMm: 3, windMaxKmh: 10, sunshineHours: 1 }
  it('puts a new level, a problem and a wait before the weather, and the weather before the AI', () => {
    expect(chooseMood({ celebrating: true, lost: true })).toBe('celebrating')
    expect(chooseMood({ lost: true, waiting: true })).toBe('lost')
    expect(chooseMood({ weather: rain, ai: 'excited' })).toBe('rainy')
    expect(chooseMood({ weather: { ...rain, tempMax: 2 }, ai: 'excited' })).toBe('cold')
    expect(chooseMood({ departure: '06:30', ai: 'happy' })).toBe('sleepy')
    expect(chooseMood({ departure: '09:00', ai: 'excited' })).toBe('excited')
    expect(chooseMood({})).toBe('happy')
  })

  it('picks the same line for the same seed', () => {
    const lines = ['a', 'b', 'c']
    expect(pickLine(lines, 'x')).toBe(pickLine(lines, 'x'))
    expect(lines).toContain(pickLine(lines, 'y'))
  })
})

const place = (id: string, category: Place['category'], rating = 2): Place => ({ id, name: id, category, rating, distance: 100, lat: 50, lon: 9 })
const city: Destination = {
  id: 'hunfeld',
  name: 'Hünfeld',
  kind: 'town',
  minutes: 35,
  transfers: 0,
  arrival: '2026-11-21T08:35:00Z',
  station: { id: 's', name: 'Hünfeld Bahnhof', lat: 50.67, lon: 9.77 },
  center: { lat: 50.67, lon: 9.77 },
  weather: null,
  places: [place('m', 'museum', 3), place('c', 'food'), place('k', 'architecture'), place('n', 'nature')],
  sightsTotal: 6,
  score: { total: 60, parts: { trip: 0.7, weather: 0.5, places: 0.6 }, weatherUnknown: true, placesUnknown: false },
}
const words: QuestWords = {
  title: (c) => `Q ${c}`,
  arrival: { title: 'arrive', description: (s) => `from ${s}` },
  place: (c) => c,
  food: { title: 'food', description: 'eat' },
  back: { title: 'back', description: (o) => `to ${o}` },
}

describe('quest', () => {
  it('fits the places to see to the hours in the town (D14d)', () => {
    expect([2, 6, 10].map(sightsFor)).toEqual([1, 3, 6])
    const ours = generatedQuest(city, 'Fulda', words) // arrive, m, k, c (food), n, back
    expect(sightsIn(ours, city)).toBe(3)
    // fewer: the last places to see go, the café and the way back stay
    expect(fitQuest(ours, city, 1, words).steps.map((x) => x.title)).toEqual(['arrive', 'm', 'c', 'back'])
    // more than the town has: all it has, and nothing left to add
    expect(sightsIn(fitQuest(ours, city, 5, words), city)).toBe(3)
    expect(canAddSight(ours, city)).toBe(false)
    // an AI quest with one place: the best ones left come before the way back, an hour and a quarter apart
    const ai = { cityId: 'hunfeld', title: 'AI', steps: [
      { time: '09:35', title: 'arrive', description: '', xp: 10 },
      { time: '10:00', title: 'm', placeId: 'm', description: '', xp: 25 },
      { time: '11:00', title: 'back', description: '', xp: 10 },
    ] }
    const more = fitQuest(ai, city, 2, words)
    expect(more.steps.map((x) => [x.title, x.time])).toEqual([['arrive', '09:35'], ['m', '10:00'], ['k', '11:15'], ['back', '12:30']])
    expect(canAddSight(more, city)).toBe(true)
  })

  it('puts the liked kinds of places in the quest, the most famous first (D14e)', () => {
    const ours = generatedQuest(city, 'Fulda', words) // arrive, m, k, c (food), n, back
    // nature only: the museum and the church go, the park stays; the café and the way back too
    const green = fitQuest(ours, city, 1, words, ['nature'])
    expect(green.steps.map((x) => x.title)).toEqual(['arrive', 'c', 'n', 'back'])
    // two places of architecture asked, the town has one: it comes first, then the best of the rest
    const famousCity = { ...city, places: city.places.map((p) => (p.id === 'n' ? { ...p, fame: 30 } : p)) }
    const arch = fitQuest({ ...ours, steps: ours.steps.filter((s) => s.title !== 'm' && s.title !== 'k' && s.title !== 'n') }, famousCity, 2, words, ['architecture'])
    expect(arch.steps.map((x) => x.title)).toEqual(['arrive', 'c', 'k', 'n', 'back']) // the famous park before the museum
    // the town has nothing of the liked kind: the quest stays as it is
    expect(fitQuest(ours, city, 3, words, ['culture']).steps).toEqual(ours.steps)
  })

  it('walks the places in one go from the station, the way to each next one told (D14f)', () => {
    // along a line east of the station: n is nearest, then m, then k; the café keeps its lunch slot
    const line = { ...city, places: [
      { ...place('m', 'museum', 3), lat: 50.67, lon: 9.79 },
      { ...place('c', 'food'), lat: 50.67, lon: 9.8 },
      { ...place('k', 'architecture'), lat: 50.67, lon: 9.81 },
      { ...place('n', 'nature'), lat: 50.67, lon: 9.775 },
    ] }
    const ours = generatedQuest(line, 'Fulda', words) // arrive, m, k, c, n, back
    const walked = walkQuest(ours, line)
    expect(walked.steps.map((x) => x.title)).toEqual(['arrive', 'n', 'm', 'c', 'k', 'back'])
    expect(walked.steps.map((x) => x.time)).toEqual(ours.steps.map((x) => x.time)) // each slot keeps its time
    const walks = walksAfter(walked, line)
    expect(walks[0]?.metres).toBeGreaterThan(300) // the station → n
    expect(walks[0]?.metres).toBeLessThan(500)
    expect(walks[1]).toBeDefined() // n → m
    expect(walks[5]).toBeUndefined() // the way back: no place after it
  })

  it('keeps each step\'s own length when the walk swaps the AI\'s places', () => {
    const line = { ...city, places: [{ ...place('far', 'museum'), lat: 50.67, lon: 9.81 }, { ...place('near', 'nature'), lat: 50.67, lon: 9.775 }] }
    const ai = { cityId: 'hunfeld', title: 'AI', steps: [
      { time: '10:00', title: 'arrive', description: '', xp: 10 },
      { time: '10:15', title: 'far', placeId: 'far', description: '', xp: 20 }, // two hours in the museum
      { time: '12:15', title: 'near', placeId: 'near', description: '', xp: 20 }, // half an hour in the park
      { time: '12:45', title: 'back', description: '', xp: 10 },
    ] }
    expect(walkQuest(ai, line).steps.map((x) => [x.title, x.time])).toEqual([['arrive', '10:00'], ['near', '10:15'], ['far', '10:45'], ['back', '12:45']])
  })

  it('takes places off, puts others in and adds chosen spare ones (D14g)', () => {
    const ours = generatedQuest(city, 'Fulda', words) // arrive, m, k, c (food), n, back - every place of the town
    const titles = (e: QuestEdits) => fitQuest(ours, city, e.sights ?? 3, words, [], e).steps.map((x) => x.title)
    // off: the quest gets shorter
    const off = removeSight(NO_EDITS, 'k', 3)
    expect(titles(off)).toEqual(['arrive', 'm', 'c', 'n', 'back'])
    // instead: the named spare place takes its spot (the town's only other one is gone already - the count stays)
    expect(titles(replaceSight(off, 'm', 'k', 2))).toEqual(['arrive', 'k', 'c', 'n', 'back'])
    expect(spareSights(fitQuest(ours, city, 2, words, [], off), city).map((p) => p.id)).toEqual(['k'])
    // a chosen spare one back in: one more (in its own slot of the plan), and it stays when the quest is cut
    const back = addSight(off, 'k', 2)
    expect(titles(back)).toEqual(['arrive', 'm', 'k', 'c', 'n', 'back'])
    expect(fitQuest(ours, city, 1, words, [], back).steps.map((x) => x.title)).toEqual(['arrive', 'k', 'c', 'back'])
  })

  it('keeps the changes of a quest in the browser, the last 30 quests', () => {
    localStorage.clear()
    saveQuestEdits('2026-11-21|hunfeld', { sights: 2, removed: ['k'], added: [] })
    expect(loadQuestEdits('2026-11-21|hunfeld')).toEqual({ sights: 2, removed: ['k'], added: [], hours: null })
    expect(loadQuestEdits('2026-11-21|fulda')).toBeNull()
    // other hours chosen later: the number is theirs again, the places taken off stay
    expect(loadQuestEdits('2026-11-21|hunfeld', 10)).toEqual({ sights: null, removed: ['k'], added: [], hours: 10 })
    saveQuestEdits('2026-11-21|hunfeld', NO_EDITS) // back to the start - nothing kept
    expect(loadQuestEdits('2026-11-21|hunfeld')).toBeNull()
    for (let i = 0; i < 35; i++) saveQuestEdits(`d|${i}`, { sights: 1, removed: [], added: [] })
    expect(loadQuestEdits('d|0')).toBeNull()
    expect(loadQuestEdits('d|34')).not.toBeNull()
  })

  it('puts the lunch the traveller chose into the quest, between the places around it (D14h)', () => {
    const ours = generatedQuest(city, 'Fulda', words) // arrive, m, k, c (food), n, back
    const at = lunchPoint(ours, city)
    expect(at).toEqual({ lat: 50, lon: 9 }) // between k and n (both at 50, 9 in this town)
    const kfc = { ...place('otm:kfc', 'food'), name: 'KFC' }
    const fast = withLunch(ours, city, 'fast', kfc, 'quick')
    expect(fast.steps[3]).toMatchObject({ title: 'KFC', placeId: 'otm:kfc', description: 'quick', time: ours.steps[3].time })
    expect(withLunch(ours, city, 'none', undefined, '').steps.map((x) => x.title)).toEqual(['arrive', 'm', 'k', 'n', 'back'])
    // nothing found yet, or no choice: the plan's lunch as it is
    expect(withLunch(ours, city, 'cafe', undefined, '')).toBe(ours)
    expect(withLunch(ours, city, null, kfc, '')).toBe(ours)
    // the step keeps the place's position: a started quest (its plan from the browser) still knows it
    expect(withStepPlaces(city, fast).places.find((p) => p.id === 'otm:kfc')).toMatchObject({ name: 'KFC', category: 'food' })
    expect(isFoodStep(fast.steps[3], city.places)).toBe(true)
  })

  it('takes the lunch step nearest to 13:00 - a morning coffee stays', () => {
    const ai = { cityId: 'hunfeld', title: 'AI', steps: [
      { time: '09:30', title: 'Кава біля вокзалу', description: '', xp: 10 },
      { time: '10:00', title: 'm', placeId: 'm', description: '', xp: 20 },
      { time: '12:45', title: 'Обід', description: '', xp: 10 },
      { time: '14:00', title: 'k', placeId: 'k', description: '', xp: 20 },
    ] }
    const kfc = { ...place('otm:kfc', 'food'), name: 'KFC' }
    expect(withLunch(ai, city, 'fast', kfc, 'quick').steps.map((x) => x.title)).toEqual(['Кава біля вокзалу', 'm', 'KFC', 'k'])
    expect(withLunch(ai, city, 'none', undefined, '').steps.map((x) => x.title)).toEqual(['Кава біля вокзалу', 'm', 'k'])
  })

  it('reads the interests from a link and from storage: known kinds only, in the app\'s order', () => {
    expect(readInterests('nature,museum,shopping')).toEqual(['museum', 'nature'])
    expect(readInterests(['culture', 7])).toEqual(['culture'])
    expect(readInterests(undefined)).toEqual([])
    expect(toggleInterest(['nature'], 'museum')).toEqual(['museum', 'nature'])
    expect(toggleInterest(['museum', 'nature'], 'museum')).toEqual(['nature'])
    const base = { from: 'Fulda', date: '2026-11-21', time: '09:00', maxMinutes: 120 }
    expect(searchParams({ ...base, interests: [] }).has('interests')).toBe(false)
    expect(searchParams({ ...base, interests: ['museum', 'nature'] }).get('interests')).toBe('museum,nature')
    expect(readSearch(new URLSearchParams('from=Fulda&date=2026-11-21&time=09:00&maxMinutes=120&interests=nature'))?.interests).toEqual(['nature'])
    expect(readSearch(new URLSearchParams('from=Fulda&date=2026-11-21&time=09:00&maxMinutes=120'))?.interests).toBeUndefined()
  })

  it('keeps the hours in the link only when they are not the default', () => {
    const base = { from: 'Fulda', date: '2026-11-21', time: '09:00', maxMinutes: 120 }
    expect(searchParams({ ...base, hours: 6 }).has('hours')).toBe(false)
    expect(searchParams({ ...base, hours: 8 }).get('hours')).toBe('8')
    expect(readSearch(new URLSearchParams('from=Fulda&date=2026-11-21&time=09:00&maxMinutes=120&hours=8'))?.hours).toBe(8)
    expect(readSearch(new URLSearchParams('from=Fulda&date=2026-11-21&time=09:00&maxMinutes=120&hours=40'))?.hours).toBeUndefined()
  })

  it('without the AI builds a day from the places: arrival, sights, a café, the way back', () => {
    const q = generatedQuest(city, 'Fulda', words)
    expect(q.steps.map((s) => s.title)).toEqual(['arrive', 'm', 'k', 'c', 'n', 'back'])
    expect(q.steps[0].time).toBe('09:35')
    const times = q.steps.map((s) => s.time)
    expect([...times].sort()).toEqual(times)
    expect(q.steps.find((s) => s.title === 'c')?.placeId).toBe('c')
  })

  it('starts on the clock of the trip: a search from Riga, Riga time', () => {
    expect(generatedQuest(city, 'Rīga', words, 'Europe/Riga').steps[0].time).toBe('10:35')
  })

  it("uses the AI's quest only for its own town", () => {
    const quest = { cityId: 'hunfeld', title: 'AI', steps: [] }
    const verdict = { top: [], comparison: '', warnings: [], quest, character: { mood: 'happy' as const, line: '' } }
    expect(questFor(city, verdict, 'Fulda', words).byAi).toBe(true)
    expect(questFor({ ...city, id: 'other' }, verdict, 'Fulda', words).byAi).toBe(false)
  })

  it('knows a lunch step by its place or its words', () => {
    expect(isFoodStep({ time: '12:00', title: 'Café X', placeId: 'c', description: '', xp: 10 }, city.places)).toBe(true)
    expect(isFoodStep({ time: '12:00', title: 'Обід у центрі', description: '', xp: 10 }, [])).toBe(true)
    expect(isFoodStep({ time: '12:00', title: 'Музей', placeId: 'm', description: '', xp: 10 }, city.places)).toBe(false)
  })
})

describe('router', () => {
  const search = { from: 'Fulda', date: '2026-11-21', time: '09:00', maxMinutes: 120 }
  it('keeps a search in the URL and reads it back', () => {
    expect(parseRoute(routeUrl({ name: 'results', search }))).toEqual({ name: 'results', search })
    expect(parseRoute(routeUrl({ name: 'quest', search, cityId: 'hunfeld' }))).toEqual({ name: 'quest', search, cityId: 'hunfeld' })
    const point = { from: '', lat: 50.55, lon: 9.68, date: '2026-11-21', time: '09:00', maxMinutes: 60 }
    expect(parseRoute(routeUrl({ name: 'results', search: point }))).toEqual({ name: 'results', search: point })
  })

  it('falls back to the search screen for a broken link', () => {
    expect(parseRoute('/results?from=Fulda&date=21.11&time=09:00&maxMinutes=120')).toEqual({ name: 'search' })
    expect(parseRoute('/results?from=Fulda&date=2026-11-21&time=09:00&maxMinutes=999')).toEqual({ name: 'search' })
    expect(parseRoute('/nowhere')).toEqual({ name: 'search' })
  })

  it('makes clean URLs and still reads the old #/ ones', () => {
    expect(routeUrl({ name: 'results', search })).toBe('/results?from=Fulda&date=2026-11-21&time=09%3A00&maxMinutes=120')
    expect(routeUrl({ name: 'progress' })).toBe('/progress')
    expect(parseRoute('#/progress')).toEqual({ name: 'progress' })
    expect(parseRoute('/progress/')).toEqual({ name: 'progress' })
  })
})

describe('bahn.de', () => {
  it('opens the timetable from the town back home at the end of the day', () => {
    const url = new URL(bahnSearchUrl('Hünfeld', 'Fulda', '2026-11-21', '16:00'))
    const hash = new URLSearchParams(url.hash.slice(1))
    expect(url.host).toBe('www.bahn.de')
    expect(hash.get('so')).toBe('Hünfeld')
    expect(hash.get('zo')).toBe('Fulda')
    expect(hash.get('hd')).toBe('2026-11-21T16:00:00')
  })

  it('opens a point in Google Maps by its coordinates', () => {
    const url = new URL(mapsUrl({ lat: 50.0865, lon: 14.4114 }))
    expect(`${url.host}${url.pathname}`).toBe('www.google.com/maps/search/')
    expect(url.searchParams.get('api')).toBe('1')
    expect(url.searchParams.get('query')).toBe('50.086500,14.411400')
  })

  it("opens the country's own railway: ÖBB filled in; SNCB and Vivi empty, with bahn.de filled in along", () => {
    expect(timetableLinks('DE', 'Hünfeld', 'Fulda', '2026-11-21', '16:00').map((l) => l.site)).toEqual(['bahn'])
    expect(timetableLinks(undefined, 'Hünfeld', 'Fulda', '2026-11-21', '16:00').map((l) => l.site)).toEqual(['bahn'])
    const [oebb] = timetableLinks('AT', 'Salzburg Hbf', 'Wien Hbf', '2026-12-19', '16:00')
    const q = new URL(oebb.url).searchParams
    expect([new URL(oebb.url).host, q.get('S'), q.get('Z'), q.get('date'), q.get('time'), q.get('start')]).toEqual([
      'fahrplan.oebb.at', 'Salzburg Hbf', 'Wien Hbf', '19.12.2026', '16:00', '1',
    ])
    expect(timetableLinks('BE', 'Brugge', 'Brussel', '2026-12-19', '16:00').map((l) => [l.site, l.filled])).toEqual([['sncb', false], ['bahn', true]])
    expect(timetableLinks('lv', 'Sigulda', 'Rīga', '2026-12-19', '16:00').map((l) => l.site)).toEqual(['vivi', 'bahn'])
  })
})
