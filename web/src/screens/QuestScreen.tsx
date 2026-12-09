import { LunchPicker } from '../components/LunchPicker'
import { lunchPoint, useFoodNear, useLunch, withLunch } from '../lib/lunch'
import { WalkNext } from '../components/WalkNext'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Search } from '../api/client'
import type { Destination, Destinations, Place, PlaceCategory, Quest, QuestStep, VerdictAnswer } from '../api/types'
import { MapLink } from '../components/MapLink'
import { WeatherChip } from '../components/CityCard'
import { TripMap } from '../components/LazyTripMap'
import type { MapPoint } from '../components/TripMap'
import { CardSkeleton, WaitingWander } from '../components/Waiting'
import { WanderSays } from '../components/Wander'
import { BackLink, Button, Chip, LinkButton, formatScore, useDuration } from '../components/ui'
import { timetableLinks } from '../lib/bahn'
import { chooseMood, EARLY_BEFORE, pickLine } from '../lib/mood'
import { earnedBadges, levelOf, progressIsStored, saveProgress, toggleStep, totalXp, useProgress, type Badge, type QuestInfo } from '../lib/progress'
import { canAddSight, fitQuest, isFoodStep, questFor, questKey, sightsFor, sightsIn, spareSights, walkQuest, walksAfter, withStepPlaces, type QuestWords } from '../lib/quest'
import { addSight, loadQuestEdits, NO_EDITS, removeSight, replaceSight, saveQuestEdits, type QuestEdits } from '../lib/questEdits'
import { PlaceButtons, SparePlaces } from '../components/PlaceEdit'
import { navigate } from '../lib/router'
import { localTime } from '../lib/time'
import type { Loadable } from '../lib/trip'
import { isRainy } from '../lib/weather'
import { namedOrigin } from './ResultsScreen'

type Props = {
  search: Search
  cityId: string
  destinations: Loadable<Destinations>
  verdict: Loadable<VerdictAnswer>
  onLevelUp: (level: number) => void
}

/** Screen 3 - the day in one town as a quest: steps with XP, done steps saved in this browser. */
export function QuestScreen({ search, cityId, destinations, verdict, onLevelUp }: Props) {
  const { t } = useTranslation()
  const back = () => navigate({ name: 'results', search })

  if (destinations.status === 'loading') {
    return (
      <div className="max-w-xl space-y-6">
        <BackLink onClick={back}>{t('quest.back')}</BackLink>
        <WaitingWander />
        <CardSkeleton count={4} />
      </div>
    )
  }
  const city = destinations.status === 'ok' ? destinations.data.cities.find((c) => c.id === cityId) : undefined
  if (destinations.status === 'error' || !city) {
    return (
      <div className="max-w-xl space-y-5">
        <BackLink onClick={back}>{t('quest.back')}</BackLink>
        <WanderSays mood="lost" line={t('quest.notFound')} size={140} />
        <Button onClick={back}>{t('quest.toResults')}</Button>
      </div>
    )
  }
  return <CityQuest key={questKey(search.date, city.id)} search={search} city={city} data={destinations.data} verdict={verdict} onLevelUp={onLevelUp} />
}

function CityQuest({
  search,
  city,
  data,
  verdict,
  onLevelUp,
}: {
  search: Search
  city: Destination
  data: Destinations
  verdict: Loadable<VerdictAnswer>
  onLevelUp: (level: number) => void
}) {
  const { t } = useTranslation()
  const duration = useDuration()
  const progress = useProgress()
  const [gain, setGain] = useState<{ xp: number; n: number; badges: Badge[] } | null>(null)
  const gainTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(gainTimer.current), [])
  // The start by name; empty for "my place" without a known town - then nothing says "a train to my place".
  const home = namedOrigin(data)

  const words: QuestWords = useMemo(
    () => ({
      title: (name) => t('quest.generated.title', { city: name }),
      arrival: { title: t('quest.generated.arrival'), description: (station) => t('quest.generated.arrivalText', { station }) },
      place: (category: PlaceCategory) => t(`quest.generated.place.${category}`),
      food: { title: t('quest.generated.food'), description: t('quest.generated.foodText') },
      back: {
        title: t('quest.generated.back'),
        description: (o) => (o ? t('quest.generated.backText', { origin: o }) : t('quest.generated.backTextHome')),
      },
    }),
    [t],
  )

  const v = verdict.status === 'ok' ? verdict.data.verdict : null
  const key = questKey(search.date, city.id)
  // "+ Ще місце / − Менше місць" (D14d): the places to see for the hours the traveller chose, moved by the buttons until
  // a tick; null - the quest as planned (the AI's own, or ours for 6 hours)
  // "Прибрати / Замінити / Можна додати" (D14g): kept in this browser for this quest until the first tick
  const hours = search.hours ?? null
  const fresh: QuestEdits = { ...NO_EDITS, sights: hours === null ? null : sightsFor(hours), hours }
  const [edits, setEditsState] = useState<QuestEdits>(() => {
    const kept = loadQuestEdits(key, hours)
    return kept ? { ...kept, sights: kept.sights ?? fresh.sights } : fresh
  })
  const setEdits = (next: QuestEdits) => {
    const own = { ...next, hours }
    setEditsState(own)
    saveQuestEdits(key, own)
  }
  const sights = edits.sights
  const setSights = (n: number) => setEdits({ ...edits, sights: n })
  const edited = edits.removed.length > 0 || edits.added.length > 0
  const changed = edited || edits.sights !== fresh.sights
  const record = progress.quests[key]
  const base = () => questFor(city, v, home, words, data.zone)
  const started = record !== undefined && Object.keys(record.done).length > 0
  // A quest once started keeps its own plan: a new AI answer later must not move the ticks to other steps.
  const planned: (Quest & { byAi: boolean }) | null = started && record.plan
    ? { cityId: city.id, ...record.plan }
    : verdict.status === 'loading'
      ? null // until the AI has answered we do not know whose quest this town gets
      : walkQuest(
          sights === null && !search.interests?.length && !edited
            ? base()
            : fitQuest(base(), city, sights ?? sightsIn(base(), city), words, search.interests, edits),
          city,
        )
  const done = (i: number) => Boolean(record?.done[i])
  // lunch on the way (D14h): the place to eat nearest to where the walk is at lunch, of the kind chosen
  const [lunch, setLunch] = useLunch()
  const { places: food, loading: lookingForFood, failed: foodFailed } = useFoodNear(planned && !started ? lunchPoint(planned, city) : null, lunch)
  const eat = food[0]
  const quest =
    planned && !started ? withLunch(planned, city, lunch, eat, t(lunch === 'fast' ? 'lunch.fastText' : 'lunch.cafeText')) : planned
  // the town with the lunch place its step carries among its own, so that the map, the step and the walk know it -
  // also once the quest is started and its plan comes from the browser
  const here = withStepPlaces(city, quest)
  const noFood =
    lunch !== null && lunch !== 'none' && !started && !lookingForFood && !foodFailed && !eat && planned !== null && lunchPoint(planned, city) !== null
  const shown = quest ? sightsIn(quest, city) : 0
  const spare = quest ? spareSights(quest, city, search.interests) : []
  // "Замінити" brings in the best spare place not taken off before; none - the button is off
  const instead = spare.find((p) => !edits.removed.includes(p.id))

  const info: QuestInfo | null = quest && {
    key,
    cityId: city.id,
    cityName: city.name,
    center: city.center,
    date: search.date,
    steps: quest.steps.length,
    rainy: isRainy(city.weather),
    early: search.time < EARLY_BEFORE,
    plan: { title: quest.title, byAi: quest.byAi, steps: quest.steps },
  }

  const toggle = (i: number) => {
    if (!quest || !info) return
    const step = quest.steps[i]
    const category = here.places.find((p) => p.id === step.placeId)?.category
    const next = toggleStep(progress, info, i, { xp: step.xp, category })
    if (!done(i)) {
      // A short "+20 XP" by the counter: the reward is seen, not only counted - and a badge this step brought. Unlike a
      // level, a badge is noted again after an undo and redo: a short note, not a dialog, so nothing is kept for it.
      const had = earnedBadges(progress)
      const badges = [...earnedBadges(next)].filter((b) => !had.has(b))
      setGain((g) => ({ xp: step.xp, n: (g?.n ?? 0) + 1, badges }))
      clearTimeout(gainTimer.current)
      gainTimer.current = setTimeout(() => setGain(null), badges.length > 0 ? 3200 : 1600)
    }
    // Celebrate a level only the first time it is reached - not again after an undo and redo.
    const best = Math.max(progress.best ?? 1, levelOf(totalXp(progress)).level)
    const after = levelOf(totalXp(next)).level
    saveProgress({ ...next, best: Math.max(best, after) })
    if (after > best) onLevelUp(after)
  }

  const nextIndex = quest ? quest.steps.findIndex((_, i) => !done(i)) : -1
  const allDone = quest !== null && nextIndex === -1
  const doneCount = quest ? quest.steps.filter((_, i) => done(i)).length : 0
  const earned = quest ? quest.steps.reduce((sum, s, i) => sum + (done(i) ? s.xp : 0), 0) : 0

  const mood = allDone
    ? 'celebrating'
    : chooseMood({
        waiting: !quest,
        hungry: quest !== null && nextIndex >= 0 && isFoodStep(quest.steps[nextIndex], here.places),
        weather: city.weather,
        departure: search.time,
        ai: quest?.byAi ? v?.character.mood : null,
      })
  const line =
    quest?.byAi && v && mood === v.character.mood
      ? v.character.line
      : pickLine(t(`wander.lines.${mood}`, { returnObjects: true }) as string[], key + doneCount)

  const lastTime = quest?.steps.at(-1)?.time ?? '17:00'
  // TripMap rebuilds its icons only when the pins really change, so a fresh array here costs nothing.
  const points = quest ? questPoints(here, quest, done) : []
  // the walk of the day (D14f): a line from the station through the places in their order, and the way to each next
  const route = points.map((p) => ({ lat: p.lat, lon: p.lon }))
  const walks = quest ? walksAfter(quest, here) : []

  return (
    // Phone: one column - the town, Вандер, the steps, the buttons, the map. Desktop: the town, Вандер and the buttons
    // stay in view on the left; the steps and their map scroll on the right.
    <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[400px_1fr] lg:items-start lg:gap-12 xl:grid-cols-[440px_1fr]">
      <div className="contents lg:sticky lg:top-[112px] lg:block lg:space-y-6">
        <header className="space-y-3 max-lg:order-1">
          <BackLink onClick={() => navigate({ name: 'results', search })}>{t('quest.back')}</BackLink>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-[28px] leading-[34px] font-bold break-words">{city.name}</h1>
              <MapLink point={city.center} label={t('maps.city', { name: city.name })} />
            </div>
            <Chip tone="primary" className="mt-1">
              {formatScore(city.score.total)} {t('unit.score')}
            </Chip>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Chip>
              <span aria-hidden>🚆</span>
              {duration(city.minutes)} · {t('unit.transfers', { count: city.transfers })}
            </Chip>
            <Chip>
              <span aria-hidden>🕘</span>
              {t('results.arrival', { time: localTime(city.arrival, data.zone) })}
            </Chip>
            <WeatherChip city={city} enrichment={data.enrichment} />
            {city.weather && city.weather.sunshineHours > 0 && (
              <Chip>
                <span aria-hidden>🌞</span>
                {t('unit.sunshine', { h: Math.round(city.weather.sunshineHours) })}
              </Chip>
            )}
            {city.sightsTotal !== null && city.sightsTotal > 0 && (
              <Chip>
                <span aria-hidden>🏰</span>
                {t('unit.places', { count: city.sightsTotal })}
              </Chip>
            )}
          </div>
        </header>
        <div className="max-lg:order-2 space-y-3">
          {quest ? <WanderSays mood={mood} line={line} /> : <WaitingWander />}
          {!progressIsStored() && (
            <p role="status" className="rounded-md border-2 border-accent bg-surface p-3 text-[13px] leading-[18px] font-semibold">
              {t('progress.notStored')}
            </p>
          )}
        </div>
        <div className="space-y-3 max-lg:order-4">
          {allDone ? (
            <p role="status" className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-success/15 px-6 font-bold text-ink">
              {t('quest.allDone')}
            </p>
          ) : (
            <Button className="w-full" disabled={!quest} onClick={() => nextIndex >= 0 && toggle(nextIndex)}>
              {t('quest.markNext')}
            </Button>
          )}
          {timetableLinks(data.origin.country, city.station.name, home, search.date, lastTime).map((l, i) => (
            <LinkButton key={l.site} className={i === 0 ? 'w-full' : 'w-full min-h-11 text-[13px]'} href={l.url}>
              {t(`quest.timetable.${l.site}`)}
              {!l.filled && <span className="font-normal"> · {t('quest.timetable.empty')}</span>}
              <span aria-hidden>↗</span>
            </LinkButton>
          ))}
        </div>
      </div>
      <div className="contents lg:block lg:space-y-6">
        <section aria-labelledby="quest-title" className="space-y-3 max-lg:order-3">
          {quest ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <h2 id="quest-title" className="min-w-0 text-[17px] leading-[22px] font-medium">
                  {t('quest.title', { title: quest.title })}
                </h2>
                <span className="relative shrink-0">
                  <Chip tone="accent" className="font-bold">
                    {t('quest.count', { done: doneCount, total: quest.steps.length, xp: earned })}
                  </Chip>
                  <span role="status" className="pointer-events-none absolute -top-7 right-0">
                    {gain && (
                      <span
                        key={gain.n}
                        className="block rounded-full bg-accent px-2 text-[13px] leading-5 font-extrabold text-ink motion-safe:animate-[rise_1.6s_ease-out_forwards]"
                      >
                        +{gain.xp} XP
                      </span>
                    )}
                    {gain && gain.badges.length > 0 && (
                      <span
                        key={`b${gain.n}`}
                        className="mt-1 block rounded-full border-2 border-ink bg-sun px-2 text-[13px] leading-5 font-bold whitespace-nowrap text-ink motion-safe:animate-pop"
                      >
                        {t('quest.newBadge', { name: gain.badges.map((b) => t(`progress.badge.${b}.name`)).join(', ') })}
                      </span>
                    )}
                  </span>
                </span>
              </div>
              {!allDone && <p className="text-[13px] leading-[18px] text-ink-muted">{t('quest.hint')}</p>}
              {!started && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" className="min-h-11 px-4" disabled={!canAddSight(quest, city)} onClick={() => setSights(shown + 1)}>
                    {t('europe.places.more')}
                  </Button>
                  <Button variant="secondary" className="min-h-11 px-4" disabled={shown <= 1} onClick={() => setSights(Math.max(1, shown - 1))}>
                    {t('europe.places.fewer')}
                  </Button>
                  {changed && (
                    <Button variant="secondary" className="min-h-11 px-4" onClick={() => setEdits(fresh)}>
                      {t('edit.reset')}
                    </Button>
                  )}
                </div>
              )}
              {!started && (
                <div className="space-y-1">
                  <LunchPicker id="quest-lunch" value={lunch} onChange={setLunch} />
                  {lookingForFood && <p className="text-[13px] leading-[18px] text-ink-muted">{t('lunch.looking')}</p>}
                  {noFood && <p className="text-[13px] leading-[18px] text-ink-muted">{t('lunch.nothing')}</p>}
                </div>
              )}
              <ol className="space-y-2.5">
                {quest.steps.map((step, i) => (
                  <StepRow
                    key={`${i}-${step.time}`}
                    step={step}
                    place={step.placeId ? here.places.find((p) => p.id === step.placeId) : undefined}
                    done={done(i)}
                    onToggle={() => toggle(i)}
                    walk={walks[i]}
                    edit={
                      !started && step.placeId && city.places.some((p) => p.id === step.placeId && p.category !== 'food')
                        ? {
                            onRemove: () => setEdits(removeSight(edits, step.placeId!, shown)),
                            onReplace: instead ? () => setEdits(replaceSight(edits, step.placeId!, instead.id, shown)) : undefined,
                          }
                        : undefined
                    }
                  />
                ))}
              </ol>
              {!started && <SparePlaces places={spare} onAdd={(id) => setEdits(addSight(edits, id, shown))} />}
              <p className="text-[13px] leading-[18px] text-ink-muted">
                {quest.byAi ? t('quest.byAi') : verdict.status === 'ok' && v ? t('quest.byWander') : t('quest.byWanderNoAi')}
              </p>
            </>
          ) : (
            <>
              <h2 id="quest-title" className="sr-only">
                {t('quest.title', { title: city.name })}
              </h2>
              <CardSkeleton count={4} />
            </>
          )}
        </section>
        {quest && (
          <div className="max-lg:order-5">
            <TripMap points={points} route={route} label={t('quest.map')} className="h-[220px] lg:h-[340px]" />
          </div>
        )}
      </div>
    </div>
  )
}

/** One step: the whole row is a toggle; its state is told by aria-pressed, its text is read as it is. */
function StepRow({
  step,
  place,
  done,
  onToggle,
  walk,
  edit,
}: {
  step: QuestStep
  place?: Place
  done: boolean
  onToggle: () => void
  walk?: { metres: number; minutes: number }
  edit?: { onRemove: () => void; onReplace?: () => void }
}) {
  const { t } = useTranslation()
  return (
    <li className="space-y-1">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={done}
        className={`flex w-full items-center gap-3 rounded-lg border-2 p-3 text-left transition-colors sm:p-4
          ${done ? 'border-primary/25 bg-primary-soft' : 'border-line bg-surface hover:border-primary/50'}`}
      >
        <span className="w-11 shrink-0 text-[12px] leading-4 font-extrabold tracking-wide tabular-nums">{step.time}</span>{' '}
        <span
          aria-hidden
          className={`grid size-6 shrink-0 place-items-center rounded-full border-2
            ${done ? 'border-success bg-success text-on-primary motion-safe:animate-pop' : 'border-ink'}`}
        >
          {done && (
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="m3.5 8.5 3 3 6-7" />
            </svg>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold break-words">
            {step.title}
            <span className="sr-only">.</span>
          </span>{' '}
          <span className="block text-[13px] leading-[18px] text-ink-muted">{step.description}</span>
        </span>{' '}
        <Chip tone="accent" className="shrink-0 font-bold">
          +{step.xp} XP
        </Chip>
      </button>
      {/* outside the toggle: a link inside a button is not allowed */}
      {place && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-3">
          <MapLink point={place} label={t('maps.place', { name: place.name })} />
          {edit && <PlaceButtons place={place} onRemove={edit.onRemove} onReplace={edit.onReplace} />}
        </div>
      )}
      {walk && <WalkNext walk={walk} className="pl-3" />}
    </li>
  )
}

/** The station and the quest's places, numbered by step. */
function questPoints(city: Destination, quest: Quest, done: (i: number) => boolean): MapPoint[] {
  const points: MapPoint[] = [{ id: 'station', lat: city.station.lat, lon: city.station.lon, label: city.station.name, kind: 'origin' }]
  quest.steps.forEach((step, i) => {
    const place = step.placeId ? city.places.find((p) => p.id === step.placeId) : undefined
    if (place) points.push({ id: `${i}-${place.id}`, lat: place.lat, lon: place.lon, label: place.name, kind: done(i) ? 'done' : 'step', number: i + 1 })
  })
  return points
}
