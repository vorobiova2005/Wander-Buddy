import './i18n'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { loadAccount } from './lib/account'
import { upgradeHashUrl } from './lib/router'

// A link from the hash days (/#/results?…) becomes the clean URL before the first screen is chosen.
upgradeHashUrl()
// Who is signed in (if this server has accounts) - and their progress merged with this browser's.
void loadAccount()
// The installable app: opens without a network (public/sw.js). Not in development - it would serve stale code.
if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(`/sw.js?v=${process.env.NEXT_PUBLIC_APP_VERSION}`).catch(() => undefined)
}

export default function Root() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  )
}
