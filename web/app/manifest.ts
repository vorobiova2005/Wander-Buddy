import type { MetadataRoute } from 'next'

/** The web app manifest (/manifest.webmanifest): what makes the site installable as an app on a phone. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Wander Buddy',
    short_name: 'Wander Buddy',
    description: 'Куди поїхати на день з Deutschland-Ticket і перші 30 днів у Німеччині.',
    lang: 'uk',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#fff6e5',
    theme_color: '#127c7a',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
