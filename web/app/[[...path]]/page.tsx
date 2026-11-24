import { notFound } from 'next/navigation'
import { ClientApp } from '../../src/ClientApp'

/** Build folders - of Next.js and of the Vite version - hold files, never screens. */
const FILE_FOLDERS = new Set(['_next', 'assets'])

/**
 * Step D04a: every path (/, /results, /quest/<town>, /progress, an old /#/ link) gets the same app, which picks the
 * screen from the URL in the browser - the behaviour of the Vite version, now served by Next.js. Step D04b splits
 * this into one file route per screen with server rendering.
 *
 * A missing file is a real 404, not the app: after a deploy an old page asking for a script that is gone must get
 * an error it understands, not HTML in place of JavaScript.
 */
export default async function Page({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params
  if (FILE_FOLDERS.has(path[0]) || /\.[a-z0-9]+$/i.test(path.at(-1) ?? '')) notFound()
  return <ClientApp />
}
