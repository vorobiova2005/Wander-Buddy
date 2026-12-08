/**
 * Hostelworld's city ids for popular student destinations. Hostelworld has no public search of a city by name
 * (checked 02.12.2026: /suggestions/, /search/, /autocomplete/ - 404), so the ids were read once by hand, 08.12.2026,
 * from each city's public page (hostelworld.com/hostels/europe/<country>/<city>/ - "type=city&id=..."); the centre is
 * the median position of the city's properties in the mobile API's answer. A city not here gets no Hostelworld
 * prices (the traveller types the price, as before). To add one: its page - its id - a line here.
 */
export type HostelworldCity = { id: number; name: string; country: string; lat: number; lon: number }

export const HOSTELWORLD_CITIES: HostelworldCity[] = [
  { id: 26, name: 'Berlin', country: 'DE', lat: 52.5167, lon: 13.4162 },
  { id: 20, name: 'Munich', country: 'DE', lat: 48.1389, lon: 11.5556 },
  { id: 1168, name: 'Hamburg', country: 'DE', lat: 53.5546, lon: 9.9718 },
  { id: 746, name: 'Frankfurt', country: 'DE', lat: 50.1042, lon: 8.655 },
  { id: 24, name: 'Cologne', country: 'DE', lat: 50.942, lon: 6.9547 },
  { id: 92, name: 'Dresden', country: 'DE', lat: 51.0542, lon: 13.7476 },
  { id: 813, name: 'Leipzig', country: 'DE', lat: 51.3417, lon: 12.3775 },
  { id: 1025, name: 'Heidelberg', country: 'DE', lat: 49.4116, lon: 8.6785 },
  { id: 722, name: 'Nuremberg', country: 'DE', lat: 49.4474, lon: 11.0823 },
  { id: 7532, name: 'Fulda', country: 'DE', lat: 50.5374, lon: 9.6751 },
  { id: 4352, name: 'Wurzburg', country: 'DE', lat: 49.7948, lon: 9.9302 },
  { id: 38, name: 'Vienna', country: 'AT', lat: 48.1972, lon: 16.3475 },
  { id: 39, name: 'Salzburg', country: 'AT', lat: 47.8088, lon: 13.0448 },
  { id: 807, name: 'Innsbruck', country: 'AT', lat: 47.2703, lon: 11.4066 },
  { id: 1817, name: 'Graz', country: 'AT', lat: 47.0705, lon: 15.4153 },
  { id: 19, name: 'Prague', country: 'CZ', lat: 50.0832, lon: 14.427 },
  { id: 285, name: 'Krakow', country: 'PL', lat: 50.0622, lon: 19.9385 },
  { id: 884, name: 'Warsaw', country: 'PL', lat: 52.2311, lon: 21.0137 },
  { id: 50, name: 'Budapest', country: 'HU', lat: 47.4978, lon: 19.0639 },
  { id: 15, name: 'Amsterdam', country: 'NL', lat: 52.3655, lon: 4.8963 },
  { id: 35, name: 'Brussels', country: 'BE', lat: 50.8468, lon: 4.352 },
  { id: 79, name: 'Bruges', country: 'BE', lat: 51.2121, lon: 3.2193 },
  { id: 17067, name: 'Ghent', country: 'BE', lat: 51.0544, lon: 3.7196 },
  { id: 352, name: 'Antwerp', country: 'BE', lat: 51.2162, lon: 4.4169 },
  { id: 14, name: 'Paris', country: 'FR', lat: 48.8619, lon: 2.3451 },
  { id: 36, name: 'Rome', country: 'IT', lat: 41.9014, lon: 12.5007 },
  { id: 32, name: 'Florence', country: 'IT', lat: 43.7784, lon: 11.2509 },
  { id: 68, name: 'Venice', country: 'IT', lat: 45.4787, lon: 12.2384 },
  { id: 649, name: 'Milan', country: 'IT', lat: 45.4811, lon: 9.2076 },
  { id: 83, name: 'Barcelona', country: 'ES', lat: 41.3906, lon: 2.1658 },
  { id: 117, name: 'Madrid', country: 'ES', lat: 40.4159, lon: -3.7027 },
  { id: 725, name: 'Lisbon', country: 'PT', lat: 38.717, lon: -9.1427 },
  { id: 3871, name: 'Porto', country: 'PT', lat: 41.1484, lon: -8.6099 },
  { id: 48, name: 'Copenhagen', country: 'DK', lat: 55.6728, lon: 12.5617 },
  { id: 340, name: 'Zurich', country: 'CH', lat: 47.3714, lon: 8.5433 },
  { id: 224, name: 'Riga', country: 'LV', lat: 56.9483, lon: 24.113 },
  { id: 583, name: 'Vilnius', country: 'LT', lat: 54.6819, lon: 25.2878 },
  { id: 451, name: 'Tallinn', country: 'EE', lat: 59.4385, lon: 24.7481 },
  { id: 470, name: 'Bratislava', country: 'SK', lat: 48.1468, lon: 17.1095 },
  { id: 306, name: 'Ljubljana', country: 'SI', lat: 46.0522, lon: 14.5077 },
  { id: 1023, name: 'Zagreb', country: 'HR', lat: 45.8131, lon: 15.9779 },
  { id: 3, name: 'London', country: 'GB', lat: 51.5132, lon: -0.1372 },
]
