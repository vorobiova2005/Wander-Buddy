import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccount } from '../lib/account'
import { formatInt } from './ui'

export type Tab = 'search' | 'map' | 'europe' | 'settle' | 'progress'

/** Icons of the "Нижнє меню" component, 24 px, stroke = currentColor. */
const ICONS: Record<Tab, ReactNode> = {
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  map: (
    <>
      <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z" />
      <path d="M9 4v13.5M15 6.5V20" />
    </>
  ),
  europe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z" />
    </>
  ),
  settle: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
      <path d="m8 9 1.5 1.5L12 8M8 15l1.5 1.5L12 14M14.5 9.5H17M14.5 15.5H17" />
    </>
  ),
  progress: (
    <>
      <path d="M8 4h8v5a4 4 0 0 1-8 0z" />
      <path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4" />
    </>
  ),
}

function Icon({ tab }: { tab: Tab }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[tab]}
    </svg>
  )
}

/** `tabs` - the tabs to show: the Map tab joins after the first search, popping in once (`animate-pop`). */
type NavProps = { tabs: Tab[]; active: Tab; onSelect: (tab: Tab) => void }

/** The Map tab appears after the first search; it pops in so the eye catches where the map now lives. */
const appear = (tab: Tab) => (tab === 'map' ? 'animate-pop' : '')

/** Phones and tablets: the bottom bar, above the system's home indicator. */
export function BottomNav({ tabs, active, onSelect }: NavProps) {
  const { t } = useTranslation()
  return (
    <nav
      aria-label={t('nav.label')}
      className="fixed inset-x-0 bottom-0 z-[1000] border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
    >
      <ul className="mx-auto flex max-w-[640px] justify-around">
        {tabs.map((tab) => (
          // five tabs share the width: on a 360 px phone each gets 72 px, enough for "30 днів" and "Прогрес"
          <li key={tab} className={`min-w-0 flex-1 ${appear(tab)}`}>
            <button
              type="button"
              onClick={() => onSelect(tab)}
              aria-current={active === tab ? 'page' : undefined}
              className={`flex min-h-16 w-full flex-col items-center justify-center gap-0.5 text-[13px] leading-[18px] font-medium
                ${active === tab ? 'text-primary' : 'text-ink-muted hover:text-ink'}`}
            >
              <Icon tab={tab} />
              {t(`nav.${tab}`)}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** From 1024 px: the "Верхнє меню (desktop)" component - logo, tabs, the player's level. */
export function TopNav({ tabs, active, onSelect, level, xp, onAccount }: NavProps & { level: number; xp: number; onAccount?: () => void }) {
  const { t } = useTranslation()
  return (
    <header className="sticky top-0 z-[1000] hidden border-b border-line bg-surface/95 backdrop-blur lg:block">
      <div className="mx-auto flex h-[72px] max-w-[1344px] items-center justify-between px-12">
        <button type="button" onClick={() => onSelect('search')} className="font-display text-[22px] leading-7 font-semibold text-primary">
          {t('app.title')}
        </button>
        <nav aria-label={t('nav.label')}>
          <ul className="flex gap-2">
            {tabs.map((tab) => (
              <li key={tab} className={appear(tab)}>
                <button
                  type="button"
                  onClick={() => onSelect(tab)}
                  aria-current={active === tab ? 'page' : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-full px-4 font-bold transition-colors
                    ${active === tab ? 'bg-primary-soft text-primary-strong' : 'text-ink-muted hover:bg-surface-alt hover:text-ink'}`}
                >
                  <Icon tab={tab} />
                  {t(`nav.${tab}`)}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onSelect('progress')}
            className="min-h-11 rounded-full bg-primary-soft px-3.5 font-bold text-primary-strong"
          >
            {t('nav.levelXp', { level, xp: formatInt(xp) })}
          </button>
          {onAccount && <AccountButton onOpen={onAccount} />}
        </div>
      </div>
    </header>
  )
}

/**
 * Phones and tablets: the app's name, the level and the account on every screen - signing in is not hidden away on
 * the progress screen (the owner, 25.11 and 02.12.2026: "it looks optional, but it is not").
 */
export function TopBarSmall({ onHome, onProgress, onAccount, level }: { onHome: () => void; onProgress: () => void; onAccount?: () => void; level: number }) {
  const { t } = useTranslation()
  return (
    <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2 sm:px-6 lg:hidden">
      <button type="button" onClick={onHome} className="min-h-11 font-display text-[20px] leading-7 font-bold text-primary">
        {t('app.title')}
      </button>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onProgress} className="relative min-h-11 rounded-full bg-primary-soft px-3 text-[13px] font-bold text-primary-strong">
          {t('nav.level', { level })}
        </button>
        {onAccount && <AccountButton onOpen={onAccount} />}
      </div>
    </header>
  )
}

const SYNC_DOT: Record<string, string> = { saved: 'bg-success', saving: 'bg-ink-muted', offline: 'bg-accent', failed: 'bg-danger-strong' }

/**
 * The account in the header: a guest sees "Увійти" (a primary button - it matters), a signed-in player the first
 * letter of their name with the state of the progress sync. Nothing while the account is being checked, when the
 * server has no accounts, or on the account screen itself (no `onOpen`).
 */
export function AccountButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation()
  const account = useAccount()
  if (account.status === 'out') {
    return (
      <button type="button" onClick={onOpen} className="min-h-11 rounded-full bg-primary px-4 font-bold text-on-primary hover:bg-primary-strong">
        {t('account.signIn')}
      </button>
    )
  }
  if (account.status !== 'in') return null
  const who = account.user.name?.trim() || account.user.email
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t('nav.account', { who, sync: t(`account.sync.${account.sync}`) })}
      title={t(`account.sync.${account.sync}`)}
      className="relative grid size-11 place-items-center rounded-full bg-primary font-bold text-on-primary uppercase"
    >
      {who.slice(0, 1)}
      <span aria-hidden className={`absolute right-0 bottom-0 size-3 rounded-full border-2 border-surface ${SYNC_DOT[account.sync] ?? 'bg-ink-muted'}`} />
    </button>
  )
}
