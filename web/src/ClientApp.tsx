'use client'

import dynamic from 'next/dynamic'

/**
 * The app runs in the browser only: its screens are built from the browser's storage (progress, the last search),
 * the user's location and Leaflet, none of which the server has. What the server renders per screen is its title
 * and description (the page files in app/) - what search engines and link previews read.
 */
export const ClientApp = dynamic(() => import('./Root'), { ssr: false })
