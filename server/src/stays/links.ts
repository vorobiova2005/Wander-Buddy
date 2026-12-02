/**
 * Where the traveller sees real prices and books: search pages of booking sites with the city and the dates
 * already filled in. No price comes back from them - the traveller types the price per night into the budget.
 *
 * Formats checked 02.12.2026: Airbnb answers 200 with the search; Booking answers a plain request with a
 * robot check (202) and opens the search in a browser. Hostelworld is left out: its city pages need the city
 * and country in English (/hostels/europe/czech-republic/prague/), and the app knows cities by local names.
 */
export type BookingSite = 'booking' | 'airbnb'

export type BookingLink = { site: BookingSite; url: string }

export type StaySearch = {
  /** The city as the traveller chose it ("Praha"). */
  city: string
  /** ISO 3166-1 alpha-2, so Airbnb does not mix up namesakes. */
  country: string
  /** YYYY-MM-DD. */
  checkIn: string
  /** YYYY-MM-DD, after checkIn. */
  checkOut: string
  guests: number
}

export function bookingLinks(s: StaySearch): BookingLink[] {
  const booking = new URL('https://www.booking.com/searchresults.html')
  // with the country, so the village Praha in Slovakia does not open Prague
  const country = new Intl.DisplayNames(['en'], { type: 'region' }).of(s.country) ?? s.country
  booking.search = new URLSearchParams({
    ss: `${s.city}, ${country}`,
    checkin: s.checkIn,
    checkout: s.checkOut,
    group_adults: String(s.guests),
    no_rooms: '1',
    group_children: '0',
  }).toString()
  // Airbnb takes the place in the path, words joined by "-", the country after "--"
  const place = `${s.city.trim().replace(/\s+/g, '-')}--${s.country}`
  const airbnb = new URL(`https://www.airbnb.com/s/${encodeURIComponent(place)}/homes`)
  airbnb.search = new URLSearchParams({ checkin: s.checkIn, checkout: s.checkOut, adults: String(s.guests) }).toString()
  return [
    { site: 'booking', url: booking.toString() },
    { site: 'airbnb', url: airbnb.toString() },
  ]
}
