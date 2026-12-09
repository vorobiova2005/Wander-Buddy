import type { TFunction } from 'i18next'
import type { Route } from './route'
import { shortDay, splitMinutes } from './time'

/** Short words that stay lowercase inside a German town name: "Frankfurt am Main", "Steinau an der Straße". */
const SMALL = new Set(['am', 'an', 'auf', 'bei', 'dem', 'den', 'der', 'die', 'das', 'im', 'in', 'ob', 'vor', 'und', 'zu', 'zum', 'zur'])

/**
 * A town id back to a readable name, for when the town's data is not at hand (a link preview, the first paint):
 * "bad-hersfeld" → "Bad Hersfeld", "frankfurt-am-main" → "Frankfurt am Main", "neuhof-2" → "Neuhof".
 * Umlauts are lost in the id ("hunfeld"); the quest screen shows the real name once its data has come.
 */
export function townFromId(id: string): string {
  return id
    .replace(/-\d+$/, '')
    .split('-')
    .filter(Boolean)
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1)))
    .join(' ')
}

/** What a town id looks like (the server makes them: lowercase words, digits, hyphens). */
export const TOWN_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * The town a quest URL names: its real name when known; null when its id is not a town id, or the server said no
 * search ever found such a town - such text never goes into a title; else the name read from the id.
 */
function questTown(cityId: string, town?: string | null): string | null {
  if (town !== undefined) return town
  return TOWN_ID.test(cityId) ? townFromId(cityId) || null : null
}

/** The browser tab's title of a screen: "Квест: Hünfeld · Wander Buddy". `town` - the real name, when known. */
export function screenTitle(route: Route, t: TFunction, town?: string | null): string {
  const name = route.name === 'quest' ? questTown(route.cityId, town) : null
  const screen = name ? t('app.titles.questTown', { town: name }) : t(`app.titles.${route.name}`)
  return `${screen} · ${t('app.title')}`
}

/** One sentence about a screen - the description search engines and messengers show under the title. */
export function screenDescription(route: Route, t: TFunction, town?: string | null): string {
  if (route.name === 'search' || route.name === 'progress' || route.name === 'account' || route.name === 'settle' || route.name === 'europe') {
    return t(`app.descriptions.${route.name}`)
  }
  const { search } = route
  const day = shortDay(search.date)
  if (route.name === 'quest') {
    const name = questTown(route.cityId, town)
    return name ? t('app.descriptions.quest', { town: name, day, time: search.time }) : t('app.descriptions.search')
  }
  const { h, m } = splitMinutes(search.maxMinutes)
  const duration = h === 0 ? t('unit.minutes', { m }) : m === 0 ? t('unit.hours', { h }) : t('unit.hoursMinutes', { h, m })
  return t('app.descriptions.results', {
    origin: search.from || t('results.myPlace'),
    day,
    time: search.time,
    limit: t('unit.upTo', { value: duration }),
  })
}
