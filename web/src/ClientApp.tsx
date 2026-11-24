'use client'

import dynamic from 'next/dynamic'

/**
 * The app runs in the browser only (step D04a): its screens read the URL, the browser's storage and the location,
 * and Leaflet needs `window`. Server rendering per screen comes with the file routes (D04b).
 */
export const ClientApp = dynamic(() => import('./Root'), { ssr: false })
