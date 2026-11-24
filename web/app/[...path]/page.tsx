import { notFound, redirect } from 'next/navigation'

/** Build folders - of Next.js and of the Vite version - hold files, never screens. */
const FILE_FOLDERS = new Set(['_next', 'assets'])

/**
 * Any other path. A missing file is a real 404: after a deploy an old page asking for a script that is gone must
 * get an error it understands, not HTML in place of JavaScript. Anything else is not a screen - to the search.
 */
export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params
  if (FILE_FOLDERS.has(path[0]) || /\.[a-z0-9]+$/i.test(path.at(-1) ?? '')) notFound()
  redirect('/')
}
