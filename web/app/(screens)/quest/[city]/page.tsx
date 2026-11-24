import { TOWN_ID } from '../../../../src/lib/titles'
import { metadataFor, routeOf, type SearchParams } from '../../metadata'

export async function generateMetadata({ params, searchParams }: { params: Promise<{ city: string }>; searchParams: SearchParams }) {
  const { city } = await params
  // Only a real town id makes a quest title; anything else ("%E0" cut off in a messenger, made-up text) is named as
  // the search form - which is also what the app shows for a link it cannot read.
  if (!TOWN_ID.test(city)) return metadataFor({ name: 'search' })
  return metadataFor(await routeOf(`/quest/${city}`, searchParams))
}

export default function Page() {
  return null
}
