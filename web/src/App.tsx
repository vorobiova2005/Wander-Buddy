import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Search } from './api/client'
import { BottomNav, TopNav, type Tab } from './components/Nav'
import { LANGUAGES, setLanguage } from './i18n'
import { Wander } from './components/Wander'
import { Button } from './components/ui'
import { gadgetOfLevel, levelOf, levelStart, totalXp, useProgress } from './lib/progress'
import { lastResults, navigate, rememberResults, routeUrl, useRoute, type Route } from './lib/router'
import { useTrip } from './lib/trip'
import { pickLine } from './lib/mood'
import { screenTitle } from './lib/titles'
import { AccountScreen } from './screens/AccountScreen'
import { EuropeScreen } from './screens/EuropeScreen'
import { SettleScreen } from './screens/SettleScreen'
import { ProgressScreen } from './screens/ProgressScreen'
import { QuestScreen } from './screens/QuestScreen'
import { ResultsScreen } from './screens/ResultsScreen'
import { SearchScreen } from './screens/SearchScreen'

/**
 * The shell: navigation (a bottom bar on phones, a top bar from 1024 px), the screen of the current URL, the
 * footer with the data credits, and the level-up moment.
 */
export default function App() {
  const { t } = useTranslation()
  const route = useRoute()
  const progress = useProgress()
  const xp = totalXp(progress)
  const { level } = levelOf(xp)
  const [levelUp, setLevelUp] = useState<number | null>(null)

  const tab: Tab =
    route.name === 'progress' || route.name === 'account'
      ? 'progress'
      : route.name === 'search'
        ? 'search'
        : route.name === 'settle'
          ? 'settle'
          : route.name === 'europe'
            ? 'europe'
            : 'map'
  // The Map tab exists once there is a map to show: a search on screen, or one earlier in this browser tab.
  // Before the first search it would lead nowhere (back to the search) and look broken.
  const hasMap = route.name === 'results' || route.name === 'quest' || lastResults() !== null
  const tabs: Tab[] = hasMap ? ['search', 'map', 'europe', 'settle', 'progress'] : ['search', 'europe', 'settle', 'progress']
  const select = (to: Tab) => {
    if (to === 'search') navigate({ name: 'search' })
    else if (to === 'progress') navigate({ name: 'progress' })
    else if (to === 'settle') navigate({ name: 'settle' })
    else if (to === 'europe') navigate({ name: 'europe' })
    else navigate(route.name === 'results' || route.name === 'quest' ? { name: 'results', search: route.search } : (lastResults() ?? { name: 'search' }))
  }

  // A new screen: say so to screen readers by moving the focus to the content.
  const main = useRef<HTMLElement>(null)
  const screenKey = route.name === 'quest' ? `quest-${route.cityId}` : route.name
  useEffect(() => {
    main.current?.focus({ preventScroll: true })
  }, [screenKey])
  // Each screen names the tab: history, bookmarks and screen readers tell the screens apart.
  // The same title the server gives the page (lib/titles.ts); the quest's own (with the town's real name) - TripScreens.
  const title = route.name === 'quest' ? null : screenTitle(route, t)
  useEffect(() => {
    if (title) document.title = title
  }, [title])

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only z-[2000] rounded bg-primary px-4 py-2 text-on-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        {t('app.skip')}
      </a>
      <TopNav tabs={tabs} active={tab} onSelect={select} level={level} xp={xp} />

      <main
        id="main"
        ref={main}
        tabIndex={-1}
        className="mx-auto w-full max-w-[640px] flex-1 px-4 pt-5 pb-8 outline-none sm:px-6 lg:max-w-[1248px] lg:px-12 lg:pt-10 lg:pb-16"
      >
        {route.name === 'search' && (
          <div className="mb-5 flex items-center justify-between lg:hidden">
            <span className="font-display text-[24px] leading-8 font-bold text-primary">{t('app.title')}</span>
            <button type="button" onClick={() => navigate({ name: 'progress' })} className="relative rounded-full bg-primary-soft px-3 py-1.5 text-[13px] font-bold text-primary-strong after:absolute after:-inset-2 after:content-['']">
              {t('nav.level', { level })}
            </button>
          </div>
        )}
        <Screen route={route} onLevelUp={setLevelUp} />
      </main>

      <Footer />
      <BottomNav tabs={tabs} active={tab} onSelect={select} />
      {levelUp !== null && <LevelUp level={levelUp} onClose={() => setLevelUp(null)} />}
    </div>
  )
}

function Screen({ route, onLevelUp }: { route: Route; onLevelUp: (level: number) => void }) {
  switch (route.name) {
    case 'search':
      return <SearchScreen />
    case 'progress':
      return <ProgressScreen />
    case 'account':
      return <AccountScreen />
    case 'settle':
      return <SettleScreen />
    case 'europe':
      return <EuropeScreen />
    case 'results':
    case 'quest':
      return <TripScreens route={route} onLevelUp={onLevelUp} />
  }
}

/** Results and quests share the data of one search. */
function TripScreens({ route, onLevelUp }: { route: Extract<Route, { search: Search }>; onLevelUp: (level: number) => void }) {
  const { t, i18n } = useTranslation()
  const trip = useTrip(route.search, i18n.language)
  const searchUrl = routeUrl({ name: 'results', search: route.search })
  // Opened from a link or reloaded: still the search the form and the Map tab come back to.
  useEffect(() => rememberResults(route.search), [searchUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  const d = trip.destinations
  // The quest's town by its real name once the towns have come ("Hünfeld", not "Hunfeld" from the id).
  const town = route.name === 'quest' && d.status === 'ok' ? d.data.cities.find((c) => c.id === route.cityId)?.name : undefined
  const questTitle = route.name === 'quest' ? screenTitle(route, t, town) : null
  useEffect(() => {
    if (questTitle) document.title = questTitle
  }, [questTitle])
  const towns = d.status === 'ok' ? t('unit.towns', { count: d.data.cities.length }) : ''
  // One quiet status line for screen readers - Вандер's jokes change every few seconds and are not announced.
  const status =
    d.status === 'loading'
      ? t('quest.status.towns')
      : d.status === 'error'
        ? t('quest.status.failed')
        : trip.verdict.status === 'loading'
          ? t('quest.status.verdict', { towns })
          : trip.verdict.status === 'ok' && trip.verdict.data.verdict
            ? t('quest.status.ready', { towns })
            : t('quest.status.readyNoAi', { towns })
  return (
    <>
      <p role="status" className="sr-only">
        {status}
      </p>
      {route.name === 'results' ? (
        <ResultsScreen search={route.search} {...trip} />
      ) : (
        <QuestScreen search={route.search} cityId={route.cityId} destinations={trip.destinations} verdict={trip.verdict} onLevelUp={onLevelUp} />
      )}
    </>
  )
}

function Footer() {
  const { t, i18n } = useTranslation()
  const links: [string, string][] = [
    ['https://transitous.org/sources/', t('app.attribution.transit')],
    ['https://open-meteo.com/', t('app.attribution.weather')],
    ['https://opentripmap.io/', t('app.attribution.places')],
    ['https://www.openstreetmap.org/copyright', t('app.attribution.osm')],
  ]
  return (
    // Required by the data licences: Transitous sources, Open-Meteo, OpenTripMap and OpenStreetMap credits.
    <footer className="border-t border-line pb-[calc(88px+env(safe-area-inset-bottom))] lg:pb-0">
      <div className="mx-auto flex max-w-[640px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-4 text-[12px] leading-4 text-ink-muted sm:px-6 lg:max-w-[1248px] lg:px-12">
        <span>{t('app.version', { version: process.env.NEXT_PUBLIC_APP_VERSION })}</span>
        <span role="group" aria-label={t('app.language')} className="flex gap-1">
          {LANGUAGES.map((lang) => (
            <button
              key={lang}
              type="button"
              lang={lang}
              aria-pressed={i18n.language === lang}
              onClick={() => setLanguage(lang)}
              className={`min-h-8 rounded-full px-2.5 font-bold ${i18n.language === lang ? 'bg-primary-soft text-primary-strong' : 'hover:text-ink'}`}
            >
              {t(`app.languageName.${lang}`)}
            </button>
          ))}
        </span>
        {links.map(([href, label]) => (
          <a key={href} className="underline decoration-line underline-offset-2 hover:text-ink" href={href} target="_blank" rel="noreferrer">
            {label}
          </a>
        ))}
      </div>
    </footer>
  )
}

function LevelUp({ level, onClose }: { level: number; onClose: () => void }) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal?.()
  }, [])
  const title = t(`progress.levels.${levelOf(levelStart(level)).title}`)
  const gadget = gadgetOfLevel(level)
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby="levelup-title"
      className="m-auto w-[min(92vw,380px)] rounded-lg border-2 border-ink bg-surface p-6 text-center backdrop:bg-ink/40 motion-safe:animate-pop"
    >
      <Wander mood="celebrating" size={170} className="mx-auto" />
      <h2 id="levelup-title" className="mt-3 text-[22px] leading-7 font-semibold">
        {t('progress.levelUp')}
      </h2>
      <p className="mt-1 text-ink-muted">{t('progress.levelUpText', { level, title })}</p>
      {gadget && <p className="mt-2 font-bold">{t('progress.newGadget', { name: t(`progress.gadget.${gadget}.name`) })}</p>}
      <p className="mt-2 font-semibold">{pickLine(t('wander.lines.celebrating', { returnObjects: true }) as string[], String(level))}</p>
      <form method="dialog" className="mt-5">
        <Button type="submit" className="w-full" autoFocus>
          {t('progress.close')}
        </Button>
      </form>
    </dialog>
  )
}
