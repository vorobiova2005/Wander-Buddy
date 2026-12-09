import { useTranslation } from 'react-i18next'
import { INTERESTS, toggleInterest, type Interest } from '../lib/interests'

/** "Що цікавить" (D14e): toggle buttons, any number on; none - every kind. The same in the search and in Travel Europe. */
export function InterestPicker({ value, onChange, id }: { value: Interest[]; onChange: (next: Interest[]) => void; id: string }) {
  const { t } = useTranslation()
  return (
    <fieldset className="space-y-2" aria-describedby={`${id}-hint`}>
      <legend className="label block">{t('interests.label')}</legend>
      <div className="flex flex-wrap gap-2">
        {INTERESTS.map((i) => {
          const on = value.includes(i)
          return (
            <button
              key={i}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(toggleInterest(value, i))}
              className={`min-h-11 cursor-pointer rounded-full border px-4 text-[14px] font-medium transition-colors ${
                on ? 'border-primary bg-primary-soft text-primary-strong' : 'border-line bg-surface text-ink hover:bg-surface-alt'
              }`}
            >
              {on && <span aria-hidden="true">✓ </span>}
              {t(`interests.${i}`)}
            </button>
          )
        })}
      </div>
      <p id={`${id}-hint`} className="text-[13px] leading-[18px] text-ink-muted">
        {t('interests.hint')}
      </p>
    </fieldset>
  )
}
