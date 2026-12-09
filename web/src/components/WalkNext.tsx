import { useTranslation } from 'react-i18next'
import { appLocale } from '../lib/time'

/** "↓ ≈ 850 м · 11 хв пішки до наступної" (D14f): the way on foot to the next place of the day. */
export function WalkNext({ walk, className = '' }: { walk: { metres: number; minutes: number }; className?: string }) {
  const { t } = useTranslation()
  const distance =
    walk.metres < 1000
      ? t('walk.metres', { n: walk.metres })
      : t('walk.km', { n: new Intl.NumberFormat(appLocale(), { maximumFractionDigits: 1 }).format(walk.metres / 1000) })
  return (
    <p className={`text-[13px] leading-[18px] text-ink-muted ${className}`}>
      <span aria-hidden>↓ </span>
      {t('walk.next', { distance, minutes: walk.minutes })}
    </p>
  )
}
