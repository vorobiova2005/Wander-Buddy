import type { ReactNode } from 'react'
import { ClientApp } from '../../src/ClientApp'

/**
 * The screens (/, /results, /quest/<town>, /progress) share the app: it lives here, above their pages, so moving
 * between screens keeps it (and its state) mounted. The pages only give each screen its server-rendered title and
 * description. Outside this group (a missing file → 404) there is no app.
 */
export default function ScreensLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ClientApp />
      {children}
    </>
  )
}
