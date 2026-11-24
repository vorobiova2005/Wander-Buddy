/** The version of the site as plain text: the container's health check and a quick look after a deploy. */
export function GET() {
  return new Response(`${process.env.NEXT_PUBLIC_APP_VERSION}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' },
  })
}
