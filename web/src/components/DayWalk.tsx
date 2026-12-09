import { useFoodNear, type Lunch } from '../lib/lunch'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Coordinates, Place } from '../api/types'
import { walkBetween, walkOrder } from '../lib/walk'
import { TripMap } from './LazyTripMap'
import type { MapPoint } from './TripMap'
import { MapLink } from './MapLink'
import { Button } from './ui'
import { WalkNext } from './WalkNext'

/**
 * The places of a day of Travel Europe on foot (D14f): in the order of one walk from the town centre, the way to each
 * next one, and on demand the day's map with the places numbered and the walk drawn. `children(place)` - the place's
 * own buttons (D14g).
 */
export function DayWalk({
  places,
  start,
  day,
  lunch = null,
  children,
}: {
  places: Place[]
  start: Coordinates & { name: string }
  day: number
  /** Lunch on the way (D14h): the place to eat nearest to the middle of the walk, after the middle place. */
  lunch?: Lunch | null
  children?: (place: Place) => React.ReactNode
}) {
  const { t } = useTranslation()
  const [map, setMap] = useState(false)
  const walk = walkOrder(start, places)
  // the middle of the walk: between the middle place and the next one (the one place - by it)
  const mid = Math.floor((walk.length - 1) / 2)
  const a = walk[mid]
  const b = walk[mid + 1] ?? a
  const { places: food, loading, failed } = useFoodNear(a && lunch !== 'none' ? { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 } : null, lunch)
  const eat = food[0]
  if (walk.length === 0) return null
  const points: MapPoint[] = [
    { id: 'start', lat: start.lat, lon: start.lon, label: start.name, kind: 'origin' },
    ...walk.map((p, i): MapPoint => ({ id: p.id, lat: p.lat, lon: p.lon, label: p.name, kind: 'step', number: i + 1 })),
    ...(eat ? [{ id: `food-${eat.id}`, lat: eat.lat, lon: eat.lon, label: eat.name, kind: 'dot' as const }] : []),
  ]
  const route = points.filter((p) => p.kind !== 'dot')
  return (
    <div className="space-y-2">
      <ol className="space-y-2">
        {walk.map((place, i) => (
          <li key={place.id} className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] leading-[20px]">
              <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full border-2 border-ink text-[12px] font-bold">
                {i + 1}
              </span>
              <span className="font-medium">{place.name}</span>
              <MapLink point={place} label={t('maps.place', { name: place.name })} />
              {children?.(place)}
            </div>
            {i === mid && lunch && lunch !== 'none' && (eat || !failed) && (
              <p className="pl-8 text-[14px] leading-[20px]">
                {eat ? (
                  <>
                    <span aria-hidden>🍽 </span>
                    {t('lunch.day', { name: eat.name })}
                    {' · '}
                    <MapLink point={eat} label={t('maps.place', { name: eat.name })} />
                  </>
                ) : (
                  <span className="text-ink-muted">{loading ? t('lunch.looking') : t('lunch.nothing')}</span>
                )}
              </p>
            )}
            {i < walk.length - 1 && <WalkNext walk={walkBetween(place, walk[i + 1])} className="pl-8" />}
          </li>
        ))}
      </ol>
      <Button variant="secondary" className="min-h-11 px-4" aria-expanded={map} onClick={() => setMap(!map)}>
        {map ? t('walk.hideMap') : t('walk.dayMap')}
      </Button>
      {map && <TripMap points={points} route={route} label={t('walk.mapLabel', { n: day })} className="h-64" maxZoom={16} />}
    </div>
  )
}
