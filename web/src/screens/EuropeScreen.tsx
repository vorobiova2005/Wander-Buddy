import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { City, Fare, Journey, TripAnswer, TripLeg, TripStop } from '../api/types'
import { TripMap } from '../components/LazyTripMap'
import type { MapPoint } from '../components/TripMap'
import { Wander } from '../components/Wander'
import { Button, Card, Chip, LinkButton, ScreenTitle } from '../components/ui'
import { chosenFare, fareKey, tripBudget, type BudgetChoices } from '../lib/budget'
import { choicesFor, daysOf, LIMITS, maxNights, newStopId, parseSaved, STORE, toRequest, toSuggest, withSuggestion, type Draft, type Saved } from '../lib/europe'
import { addDays, localTime, shortDay, splitMinutes, todayBerlin } from '../lib/time'

/**
 * "Travel Europe" (docs/trip.md): a start, a few cities with nights in each → the journeys and ticket prices of every
 * leg, places to sleep (OpenStreetMap, booking links) and to see, the day plan as a quest, and a budget of our own
 * rules (lib/budget.ts). The form and the typed prices stay in this browser.
 */

function load(): Saved {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORE)
  } catch {
    // private mode: a fresh form
  }
  return parseSaved(raw, todayBerlin())
}

type Load = { status: 'idle' } | { status: 'loading' } | { status: 'error'; code: string } | { status: 'ok'; trip: TripAnswer; guests: number }

export function EuropeScreen() {
  const { t, i18n } = useTranslation()
  const [initial] = useState(load)
  const [draft, setDraft] = useState<Draft>(initial.draft)
  const [choices, setChoices] = useState<BudgetChoices>(initial.choices)
  const [result, setResult] = useState<Load>({ status: 'idle' })
  const request = useRef<AbortController | null>(null)
  // leaving the screen: the trip being planned is not waited for
  useEffect(() => () => request.current?.abort(), [])

  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ draft, choices } satisfies Saved))
    } catch {
      // private mode: the trip just is not remembered
    }
  }, [draft, choices])

  const req = toRequest(draft)
  const plan = () => {
    if (!req) return
    request.current?.abort()
    const ctrl = new AbortController()
    request.current = ctrl
    setResult({ status: 'loading' })
    api.trip(req, i18n.language, ctrl.signal).then(
      (trip) => {
        setChoices((c) => choicesFor(trip, c))
        setResult({ status: 'ok', trip, guests: req.guests })
      },
      (err: { code?: string; name?: string }) => {
        if (err.name !== 'AbortError') setResult({ status: 'error', code: err.code ?? 'network' })
      },
    )
  }
  // A changed form: the trip below would be for the old one.
  const change = (d: Draft | ((current: Draft) => Draft)) => {
    setDraft(d)
    if (result.status === 'ok' || result.status === 'error') setResult({ status: 'idle' })
  }

  return (
    <div className="mx-auto max-w-[720px] space-y-4">
      <ScreenTitle sub={t('europe.sub')}>{t('europe.title')}</ScreenTitle>
      <TripForm draft={draft} onChange={change} onSubmit={plan} busy={result.status === 'loading'} ready={req !== null} />
      {result.status === 'loading' && (
        <p role="status" className="text-ink-muted">
          {t('europe.loading')}
        </p>
      )}
      {result.status === 'error' && <p role="alert">{t(`europe.errors.${result.code}`, { defaultValue: t('europe.errors.other') })}</p>}
      {result.status === 'ok' && <Trip trip={result.trip} guests={result.guests} choices={choices} onChoices={setChoices} />}
    </div>
  )
}

// ---- the form ---------------------------------------------------------------------------------------

type DraftChange = (d: Draft | ((current: Draft) => Draft)) => void

function TripForm({ draft, onChange, onSubmit, busy, ready }: { draft: Draft; onChange: DraftChange; onSubmit: () => void; busy: boolean; ready: boolean }) {
  const { t } = useTranslation()
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch })
  // nights changed by hand: the days of the trip follow them
  const setStops = (stops: Draft['stops']) => set({ stops, days: daysOf(stops) })
  const setStop = (i: number, patch: Partial<Draft['stops'][number]>) => setStops(draft.stops.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const today = todayBerlin()
  const field = 'min-h-11 w-full rounded-md border-2 border-line bg-bg px-3 font-bold'
  return (
    <Card as="section" className="p-5">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <CityPicker label={t('europe.form.home')} city={draft.home} onPick={(home) => set({ home })} />
        <SuggestBox draft={draft} onChange={onChange} />
        <fieldset className="space-y-3">
          <legend className="label mb-1">{t('europe.form.cities')}</legend>
          {draft.stops.map((s, i) => (
            <div key={s.id} className="space-y-2 rounded-md border-2 border-line p-3">
              <CityPicker label={t('europe.form.city', { n: i + 1 })} city={s.city} onPick={(city) => setStop(i, { city })} />
              <div className="flex items-end gap-3">
                <label className="block flex-1 space-y-1">
                  <span className="label block">{t('europe.form.nights')}</span>
                  <select value={s.nights} onChange={(e) => setStop(i, { nights: Number(e.target.value) })} className={field}>
                    {Array.from({ length: maxNights(draft, i) }, (_, n) => n + 1).map((n) => (
                      <option key={n} value={n}>
                        {t('unit.nights', { count: n })}
                      </option>
                    ))}
                  </select>
                </label>
                {draft.stops.length > 1 && (
                  <Button
                    variant="secondary"
                    aria-label={t('europe.form.removeCity', { label: t('europe.form.city', { n: i + 1 }) })}
                    onClick={() => setStops(draft.stops.filter((_, j) => j !== i))}
                  >
                    {t('europe.form.remove')}
                  </Button>
                )}
              </div>
            </div>
          ))}
          {draft.stops.length < LIMITS.stops && (
            <Button variant="secondary" onClick={() => setStops([...draft.stops, { id: newStopId(), city: null, nights: 1 }])}>
              {t('europe.form.add')}
            </Button>
          )}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="label block">{t('europe.form.start')}</span>
            <input type="date" required min={today} max={addDays(today, 180)} value={draft.start} onChange={(e) => set({ start: e.target.value })} className={field} />
          </label>
          <label className="block space-y-1">
            <span className="label block">{t('europe.form.guests')}</span>
            <select value={draft.guests} onChange={(e) => set({ guests: Number(e.target.value) })} className={field}>
              {Array.from({ length: LIMITS.guests }, (_, n) => n + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5" checked={draft.returnHome} onChange={(e) => set({ returnHome: e.target.checked })} />
          {t('europe.form.returnHome')}
        </label>
        <Button type="submit" disabled={!ready || busy} aria-busy={busy} className="w-full sm:w-auto">
          {t('europe.form.submit')}
        </Button>
      </form>
    </Card>
  )
}

/**
 * "Suggest a route": the days, the countries (picked, or how many) - by default 2 days, 1 country - and the stops
 * already in the form go to the server; the empty stops come back filled, all of it editable. Asking again keeps
 * what the traveller put in or changed.
 */
function SuggestBox({ draft, onChange }: { draft: Draft; onChange: DraftChange }) {
  const { t, i18n } = useTranslation()
  const [available, setAvailable] = useState<string[]>([])
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'error' } | { status: 'done'; notes: string[] }>({ status: 'idle' })
  useEffect(() => {
    api.tripCountries().then(setAvailable, () => setAvailable([]))
  }, [])
  const names = new Intl.DisplayNames([i18n.language], { type: 'region' })
  const country = (cc: string) => names.of(cc) ?? cc
  const req = toSuggest(draft)
  const field = 'min-h-11 w-full rounded-md border-2 border-line bg-bg px-3 font-bold'
  const toggle = (cc: string) =>
    onChange({ ...draft, countries: draft.countries.includes(cc) ? draft.countries.filter((c) => c !== cc) : [...draft.countries, cc].slice(0, LIMITS.countries) })
  const suggest = () => {
    if (!req) return
    setState({ status: 'loading' })
    api.suggestTrip(req).then(
      (s) => {
        // onto the form as it is now - not as it was at the tap
        onChange((current) => withSuggestion(current, s))
        const list = (codes: string[]) => codes.map(country).join(', ')
        const notes = [
          ...(s.tooFar.length ? [t('europe.suggest.tooFar', { countries: list(s.tooFar) })] : []),
          ...(s.dropped.length ? [t('europe.suggest.dropped', { countries: list(s.dropped) })] : []),
          ...(s.shortened ? [t('europe.suggest.shortened', { count: s.days })] : []),
          ...(s.stops.length === 0 && s.tooFar.length === 0 ? [t('europe.suggest.nothing')] : []),
        ]
        setState({ status: 'done', notes })
      },
      () => setState({ status: 'error' }),
    )
  }
  const sorted = [...available].sort((a, b) => country(a).localeCompare(country(b), i18n.language))
  return (
    <fieldset className="space-y-3 rounded-md bg-surface-alt p-3">
      <legend className="float-left w-full font-semibold">{t('europe.suggest.title')}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="label block">{t('europe.suggest.days')}</span>
          <select value={draft.days} onChange={(e) => onChange({ ...draft, days: Number(e.target.value) })} className={field}>
            {Array.from({ length: LIMITS.days.max - LIMITS.days.min + 1 }, (_, n) => n + LIMITS.days.min).map((n) => (
              <option key={n} value={n}>
                {t('unit.days', { count: n })}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="label block">{t('europe.suggest.countryCount')}</span>
          <select
            value={Math.max(draft.countryCount, draft.countries.length)}
            onChange={(e) => onChange({ ...draft, countryCount: Number(e.target.value) })}
            className={field}
          >
            {Array.from({ length: LIMITS.countries }, (_, n) => n + 1).map((n) => (
              <option key={n} value={n} disabled={n < draft.countries.length}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      {sorted.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-primary">
            {draft.countries.length ? t('europe.suggest.picked', { countries: draft.countries.map(country).join(', ') }) : t('europe.suggest.pick')}
          </summary>
          <div className="flex flex-wrap gap-2 pt-2">
            {sorted.map((cc) => (
              <label key={cc} className={`inline-flex min-h-11 items-center gap-2 rounded-full border-2 px-3 ${draft.countries.includes(cc) ? 'border-primary bg-primary-soft' : 'border-line'}`}>
                <input
                  type="checkbox"
                  className="size-4"
                  checked={draft.countries.includes(cc)}
                  disabled={!draft.countries.includes(cc) && draft.countries.length >= LIMITS.countries}
                  onChange={() => toggle(cc)}
                />
                {country(cc)}
              </label>
            ))}
          </div>
        </details>
      )}
      <Button
        variant="secondary"
        onClick={suggest}
        disabled={!req || state.status === 'loading'}
        aria-busy={state.status === 'loading'}
        aria-describedby={draft.home ? undefined : 'suggest-needs-home'}
      >
        {draft.stops.some((s) => s.city) ? t('europe.suggest.again') : t('europe.suggest.ask')}
      </Button>
      {!draft.home && (
        <p id="suggest-needs-home" className="text-[13px] text-ink-muted">
          {t('europe.suggest.needHome')}
        </p>
      )}
      <div role="status" className="space-y-1 text-[13px]">
        {state.status === 'done' && state.notes.map((n) => <p key={n}>{n}</p>)}
        {state.status === 'error' && <p>{t('europe.suggest.failed')}</p>}
      </div>
    </fieldset>
  )
}

/** A city by name: suggestions from /api/cities after a pause in typing, so not every key press asks the server. */
function CityPicker({ label, city, onPick }: { label: string; city: City | null; onPick: (c: City | null) => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [found, setFound] = useState<City[]>([])
  // after a pick the focus goes to "Змінити", after "Змінити" back to the field - never lost to the page
  const focusNext = useRef<'change' | 'input' | null>(null)
  const changeButton = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focusNext.current === 'change') changeButton.current?.focus()
    if (focusNext.current === 'input') input.current?.focus()
    focusNext.current = null
  }, [city])
  useEffect(() => {
    const q = text.trim()
    if (q.length < 2) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      api.cities(q, ctrl.signal).then(setFound, () => setFound([]))
    }, 350)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [text])
  // fewer than two letters: no suggestions (the last ones are not shown, nothing is asked)
  const shown = text.trim().length >= 2 ? found : []

  if (city) {
    return (
      <div className="space-y-1">
        <span className="label block">{label}</span>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span className="font-bold">{cityLabel(city)}</span>
          <button
            ref={changeButton}
            type="button"
            aria-label={t('europe.form.changeCity', { label })}
            className="min-h-11 text-primary underline underline-offset-2"
            onClick={() => {
              focusNext.current = 'input'
              onPick(null)
            }}
          >
            {t('europe.form.change')}
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-1">
      <label className="block space-y-1">
        <span className="label block">{label}</span>
        <input
          ref={input}
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setFound([]) // the last suggestions belong to the old text
          }}
          placeholder={t('europe.form.cityPlaceholder')}
          autoComplete="off"
          className="min-h-11 w-full rounded-md border-2 border-line bg-bg px-3"
        />
      </label>
      <p className="sr-only" aria-live="polite">
        {text.trim().length >= 2 ? t('europe.form.found', { count: shown.length }) : ''}
      </p>
      {shown.length > 0 && (
        <ul className="divide-y divide-line rounded-md border-2 border-line" aria-label={t('europe.form.suggestions')}>
          {shown.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="min-h-11 w-full px-3 text-left hover:bg-primary-soft"
                onClick={() => {
                  focusNext.current = 'change'
                  onPick(c)
                  setText('')
                  setFound([])
                }}
              >
                {cityLabel(c)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const cityLabel = (c: City) => `${c.name}, ${c.country}${c.region ? ` · ${c.region}` : ''}`

// ---- the trip ---------------------------------------------------------------------------------------

function Trip({ trip, guests, choices, onChoices }: { trip: TripAnswer; guests: number; choices: BudgetChoices; onChoices: (c: BudgetChoices) => void }) {
  const { t } = useTranslation()
  const cityName = (id: string) => trip.stops.find((s) => s.city.id === id)?.city.name ?? ''
  const placeName = new Map(trip.stops.flatMap((s) => s.places.map((p) => [p.id, p.name] as const)))
  const points: MapPoint[] = [
    { ...trip.legs[0].from, id: `home-${trip.legs[0].from.id}`, label: trip.legs[0].from.name, kind: 'origin' },
    ...trip.stops.map((s, i): MapPoint => ({ id: `${s.city.id}-${i}`, lat: s.city.lat, lon: s.city.lon, label: s.city.name, kind: 'top', number: i + 1 })),
  ]
  return (
    <>
      {trip.plan.line ? (
        <div className="flex items-center gap-3">
          <Wander mood="excited" size={56} />
          <p className="font-semibold">{trip.plan.line}</p>
        </div>
      ) : (
        <p className="text-[13px] text-ink-muted">{t('europe.byRules')}</p>
      )}
      <TripMap points={points} label={t('europe.mapLabel')} className="h-64" maxZoom={7} />
      <Budget trip={trip} guests={guests} choices={choices} onChoices={onChoices} />
      <section aria-labelledby="days" className="space-y-3">
        <h2 id="days" className="text-[17px] leading-[22px] font-medium">
          {t('europe.days')}
        </h2>
        <ol className="space-y-3">
          {trip.plan.days.map((d, i) => {
            const legs = trip.legs.filter((l) => l.date === d.date)
            const stop = trip.stops.find((s) => s.arrive === d.date)
            return (
              <li key={d.date}>
                <Card className="space-y-3 p-4">
                  <h3 className="font-bold">{t('europe.day', { n: i + 1, day: shortDay(d.date), city: cityName(d.city) })}</h3>
                  {legs.map((leg) => (
                    <Leg key={`${leg.from.id}-${leg.to.id}`} leg={leg} legIndex={trip.legs.indexOf(leg)} choices={choices} onChoices={onChoices} />
                  ))}
                  {stop && <Sleep stop={stop} choices={choices} onChoices={onChoices} />}
                  {d.places.length > 0 && (
                    <ul className="list-disc pl-5 text-[15px] leading-[20px]">
                      {d.places.map((id) => (
                        <li key={id}>{placeName.get(id) ?? id}</li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[13px] leading-[18px] text-ink-muted">{d.tip || t(d.places.length ? 'europe.tipPlaces' : 'europe.tipFree')}</p>
                </Card>
              </li>
            )
          })}
        </ol>
      </section>
      <p className="text-[12px] text-ink-muted">{t('europe.sources')}</p>
    </>
  )
}

function Duration({ minutes }: { minutes: number }) {
  const { t } = useTranslation()
  const { h, m } = splitMinutes(minutes)
  return <>{h === 0 ? t('unit.minutes', { m }) : m === 0 ? t('unit.hours', { h }) : t('unit.hoursMinutes', { h, m })}</>
}

function JourneyLine({ j }: { j: Journey }) {
  const { t } = useTranslation()
  return (
    <li className="text-[13px] leading-[18px]">
      <span className="font-bold">
        {localTime(j.departure)}–{localTime(j.arrival)}
      </span>{' '}
      · <Duration minutes={j.minutes} /> · {t('unit.transfers', { count: j.transfers })} · {j.legs.map((l) => l.line ?? l.mode).join(' → ')}
    </li>
  )
}

function Leg({ leg, legIndex, choices, onChoices }: { leg: TripLeg; legIndex: number; choices: BudgetChoices; onChoices: (c: BudgetChoices) => void }) {
  const { t } = useTranslation()
  // the cheapest of each mode - the choice that matters; the source's own page has the rest
  const options = (['train', 'bus', 'flight'] as const).map((m) => leg.fares.find((f) => f.mode === m && f.price.currency === 'EUR')).filter((f): f is Fare => f !== undefined)
  const chosen = chosenFare(leg, choices.fares[legIndex])
  return (
    <div className="space-y-2 rounded-md bg-surface-alt p-3">
      <p className="font-semibold">{t('europe.leg', { from: leg.from.name, to: leg.to.name })}</p>
      {leg.problem ? (
        <p className="text-[13px]">{t(`europe.problem.${leg.problem}`)}</p>
      ) : (
        <ul className="space-y-1">
          {leg.journeys.slice(0, 3).map((j) => (
            <JourneyLine key={j.departure + j.arrival} j={j} />
          ))}
        </ul>
      )}
      {options.length > 0 ? (
        <fieldset className="space-y-1">
          <legend className="label">{t('europe.tickets')}</legend>
          {options.map((f) => (
            <div key={fareKey(f)} className="flex min-h-11 items-center gap-3 text-[15px]">
              <label className="flex flex-1 items-center gap-3">
                <input
                  type="radio"
                  name={`fare-${legIndex}`}
                  className="size-5"
                  checked={chosen !== undefined && fareKey(chosen) === fareKey(f)}
                  onChange={() => onChoices({ ...choices, fares: { ...choices.fares, [legIndex]: fareKey(f) } })}
                />
                <span>
                  {t(`europe.mode.${f.mode}`)} · {f.carriers.join(', ')} · {t('europe.from')} <span className="font-bold">{euro(f.price.amount)}</span>
                </span>
              </label>
              <a
                href={f.url}
                target="_blank"
                rel="noreferrer"
                aria-label={t('europe.buyMode', { mode: t(`europe.mode.${f.mode}`), carrier: f.carriers.join(', ') })}
                className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
              >
                {t('europe.buy')}
              </a>
            </div>
          ))}
        </fieldset>
      ) : (
        <p className="text-[13px] text-ink-muted">{t('europe.noPrice')}</p>
      )}
    </div>
  )
}

function Sleep({ stop, choices, onChoices }: { stop: TripStop; choices: BudgetChoices; onChoices: (c: BudgetChoices) => void }) {
  const { t } = useTranslation()
  const typed = choices.nightly[stop.city.id]
  return (
    <div className="space-y-2 rounded-md border-2 border-line p-3">
      <p className="font-semibold">{t('europe.sleep', { city: stop.city.name, count: stop.nights })}</p>
      {stop.stays.length > 0 && (
        <ul className="space-y-0.5 text-[13px] leading-[18px]">
          {stop.stays.slice(0, 5).map((s) => (
            <li key={s.id}>
              {s.name} · {t(`europe.stay.${s.kind}`)} · {t('europe.km', { km: s.distanceKm })}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {stop.links.map((l) => (
          <LinkButton key={l.site} href={l.url} className="min-h-11 px-4">
            {t(`europe.site.${l.site}`)}
          </LinkButton>
        ))}
      </div>
      <label className="block space-y-1">
        <span className="label block">{t('europe.nightly', { city: stop.city.name })}</span>
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          value={typed ?? ''}
          onChange={(e) => {
            const nightly = { ...choices.nightly }
            if (e.target.value === '') delete nightly[stop.city.id]
            else nightly[stop.city.id] = Number(e.target.value)
            onChoices({ ...choices, nightly })
          }}
          className="min-h-11 w-40 rounded-md border-2 border-line bg-bg px-3 font-bold"
        />
      </label>
    </div>
  )
}

const euro = (n: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n)

function Budget({ trip, guests, choices, onChoices }: { trip: TripAnswer; guests: number; choices: BudgetChoices; onChoices: (c: BudgetChoices) => void }) {
  const { t } = useTranslation()
  const b = tripBudget(trip, choices, guests)
  const row = (label: string, value: number) => (
    <div className="flex justify-between gap-3">
      <dt>{label}</dt>
      <dd className="font-bold">{euro(value)}</dd>
    </div>
  )
  return (
    <section aria-labelledby="budget">
      <Card className="space-y-3 p-5">
        <h2 id="budget" className="text-[17px] leading-[22px] font-medium">
          {t('europe.budget.title')}
        </h2>
        <dl className="space-y-1 text-[15px]">
          {row(t('europe.budget.tickets', { count: guests }), b.tickets)}
          {row(t('europe.budget.sleep'), b.sleep)}
          {row(t('europe.budget.spending'), b.spending)}
          <div className="flex justify-between gap-3 border-t-2 border-line pt-1 text-[17px]">
            <dt className="font-bold">{t('europe.budget.total')}</dt>
            <dd className="font-bold">{euro(b.total)}</dd>
          </div>
        </dl>
        <label className="block space-y-1">
          <span className="label block">{t('europe.budget.daily')}</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            value={choices.daily || ''}
            onChange={(e) => onChoices({ ...choices, daily: Number(e.target.value) || 0 })}
            className="min-h-11 w-40 rounded-md border-2 border-line bg-bg px-3 font-bold"
          />
        </label>
        {(b.legsWithoutPrice.length > 0 || b.citiesWithoutPrice.length > 0) && (
          <div className="flex flex-wrap gap-2">
            {b.legsWithoutPrice.map((i) => (
              <Chip key={`leg-${i}`}>{t('europe.budget.legMissing', { from: trip.legs[i].from.name, to: trip.legs[i].to.name })}</Chip>
            ))}
            {b.citiesWithoutPrice.map((id) => (
              <Chip key={id} tone="accent">
                {t('europe.budget.sleepMissing', { city: trip.stops.find((s) => s.city.id === id)?.city.name })}
              </Chip>
            ))}
          </div>
        )}
      </Card>
    </section>
  )
}
