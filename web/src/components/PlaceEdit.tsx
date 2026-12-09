import { useTranslation } from 'react-i18next'
import type { Place } from '../api/types'

const small = 'min-h-11 cursor-pointer rounded-full border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-surface-alt disabled:cursor-not-allowed disabled:opacity-50'

/** "✕ Прибрати" and "⇄ Замінити" of one place (D14g): the day gets shorter, or the best spare place takes its spot. */
export function PlaceButtons({ place, onRemove, onReplace }: { place: Place; onRemove: () => void; onReplace?: () => void }) {
  const { t } = useTranslation()
  return (
    <span className="flex flex-wrap gap-1.5">
      <button type="button" className={small} onClick={onRemove} aria-label={t('edit.removeName', { name: place.name })}>
        <span aria-hidden>✕ </span>
        {t('edit.remove')}
      </button>
      <button type="button" className={small} onClick={onReplace} disabled={!onReplace} aria-label={t('edit.replaceName', { name: place.name })}>
        <span aria-hidden>⇄ </span>
        {t('edit.replace')}
      </button>
    </span>
  )
}

/** "Можна додати": the town's places not in the plan, best first - a tap puts one in (D14g). */
export function SparePlaces({ places, onAdd, limit = 6 }: { places: Place[]; onAdd: (id: string) => void; limit?: number }) {
  const { t } = useTranslation()
  if (places.length === 0) return null
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] leading-[18px] text-ink-muted">{t('edit.spares')}</p>
      <ul className="flex flex-wrap gap-1.5">
        {places.slice(0, limit).map((p) => (
          <li key={p.id}>
            <button type="button" className={small} onClick={() => onAdd(p.id)} aria-label={t('edit.addName', { name: p.name })}>
              <span aria-hidden>+ </span>
              {p.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
