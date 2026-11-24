import './i18n'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { upgradeHashUrl } from './lib/router'

// A link from the hash days (/#/results?…) becomes the clean URL before the first screen is chosen.
upgradeHashUrl()

export default function Root() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  )
}
