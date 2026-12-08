/**
 * "The timetable back home" on the railway's own site of the country the trip starts in - the app never books
 * anything, it only opens the official timetable. Checked live 08.12.2026 in Chrome:
 * - DE bahn.de and AT ÖBB Scotty take the trip in the link and show the journeys (regional trains too);
 * - BE SNCB (belgiantrain.be - its planner answers scripts with a Cloudflare check, no documented link) and
 *   LV Vivi (vivi.lv - a form with a security token and stop ids) cannot be filled from a link: their planner opens
 *   empty, and bahn.de - which knows their trains too - comes along with the trip filled in.
 */
export type TimetableSite = 'bahn' | 'oebb' | 'sncb' | 'vivi'
export type TimetableLink = { site: TimetableSite; url: string; filled: boolean }

export function bahnSearchUrl(from: string, to: string, date: string, time: string): string {
  const hash = new URLSearchParams({ sts: 'true', so: from, ...(to ? { zo: to } : {}), hd: `${date}T${time}:00`, hza: 'D', ar: 'false' })
  return `https://www.bahn.de/buchung/fahrplan/suche#${hash.toString()}`
}

/** ÖBB Scotty: it finds the stations by name and opens the results (date DD.MM.YYYY). */
export function oebbSearchUrl(from: string, to: string, date: string, time: string): string {
  const [y, m, d] = date.split('-')
  const q = new URLSearchParams({ language: 'de_DE', S: from, ...(to ? { Z: to } : {}), date: `${d}.${m}.${y}`, time, start: '1' })
  return `https://fahrplan.oebb.at/webapp/?${q.toString()}`
}

const EMPTY: Record<'sncb' | 'vivi', string> = {
  sncb: 'https://www.belgiantrain.be/en/travel-info/prepare-for-your-journey/plan-your-journey-with-the-route-planner',
  vivi: 'https://www.vivi.lv/en/',
}

/** The links for the way back, the country's own railway first; a site that cannot be filled brings bahn.de along. */
export function timetableLinks(country: string | undefined, from: string, to: string, date: string, time: string): TimetableLink[] {
  const bahn: TimetableLink = { site: 'bahn', url: bahnSearchUrl(from, to, date, time), filled: true }
  switch ((country ?? 'DE').toUpperCase()) {
    case 'AT':
      return [{ site: 'oebb', url: oebbSearchUrl(from, to, date, time), filled: true }]
    case 'BE':
      return [{ site: 'sncb', url: EMPTY.sncb, filled: false }, bahn]
    case 'LV':
      return [{ site: 'vivi', url: EMPTY.vivi, filled: false }, bahn]
    default:
      return [bahn]
  }
}
