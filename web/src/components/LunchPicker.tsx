import { useTranslation } from 'react-i18next'
import { LUNCHES, type Lunch } from '../lib/lunch'

/** "Обід на маршруті" (D14h): one of three, or none (tap the chosen one again) - the plan's own lunch. */
export function LunchPicker({ value, onChange, id }: { value: Lunch | null; onChange: (l: Lunch | null) => void; id: string }) {
  const { t } = useTranslation()
  return (
    <fieldset className="space-y-2" aria-describedby={`${id}-hint`}>
      <legend className="label block">{t('lunch.label')}</legend>
      <div className="flex flex-wrap gap-2">
        {LUNCHES.map((l) => {
          const on = value === l
          return (
            <button
              key={l}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? null : l)}
              className={`min-h-11 cursor-pointer rounded-full border px-4 text-[14px] font-medium transition-colors ${
                on ? 'border-primary bg-primary-soft text-primary-strong' : 'border-line bg-surface text-ink hover:bg-surface-alt'
              }`}
            >
              {on && <span aria-hidden="true">✓ </span>}
              {t(`lunch.${l}`)}
            </button>
          )
        })}
      </div>
      <p id={`${id}-hint`} className="text-[13px] leading-[18px] text-ink-muted">
        {t('lunch.hint')}
      </p>
    </fieldset>
  )
}
