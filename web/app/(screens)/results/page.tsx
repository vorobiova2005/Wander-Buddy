import { metadataFor, routeOf, type SearchParams } from '../metadata'

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }) {
  return metadataFor(await routeOf('/results', searchParams))
}

export default function Page() {
  return null
}
