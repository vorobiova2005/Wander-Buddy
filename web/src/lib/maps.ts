/**
 * "На мапі": a point opened in Google Maps (its documented Maps URLs - the app or the site, whichever the device has)
 * by its coordinates - a name alone could find a namesake in another town.
 */
export function mapsUrl(point: { lat: number; lon: number }): string {
  const q = new URLSearchParams({ api: '1', query: `${point.lat.toFixed(6)},${point.lon.toFixed(6)}` })
  return `https://www.google.com/maps/search/?${q.toString()}`
}
