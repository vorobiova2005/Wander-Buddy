import './i18n'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { loadAccount } from './lib/account'
import { upgradeHashUrl } from './lib/router'

// A link from the hash days (/#/results?…) becomes the clean URL before the first screen is chosen.
upgradeHashUrl()
// Who is signed in (if this server has accounts) - and their progress merged with this browser's.
void loadAccount()

export default function Root() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  )
}
