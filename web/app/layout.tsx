import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '../src/index.css'

export const metadata: Metadata = {
  title: 'Wander Buddy',
  applicationName: 'Wander Buddy',
  icons: { icon: { url: '/favicon.svg', type: 'image/svg+xml' }, apple: '/icons/apple-touch-icon.png' },
  // Installed on an iPhone ("На початковий екран"): a full-screen app with its own name.
  appleWebApp: { capable: true, title: 'Wander Buddy', statusBarStyle: 'default' },
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#127c7a' }

/** The document. The app itself is mounted by the screens' layout - app/(screens)/layout.tsx. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="uk">
      <body>{children}</body>
    </html>
  )
}
