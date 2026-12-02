import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { City } from '../api/types'

/** A city by name: suggestions from /api/cities after a pause in typing, so not every key press asks the server. */
export function CityPicker({ label, city, onPick }: { label: string; city: City | null; onPick: (c: City | null) => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [found, setFound] = useState<City[]>([])
  // after a pick the focus goes to "Змінити", after "Змінити" back to the field - never lost to the page
  const focusNext = useRef<'change' | 'input' | null>(null)
  const changeButton = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focusNext.current === 'change') changeButton.current?.focus()
    if (focusNext.current === 'input') input.current?.focus()
    focusNext.current = null
  }, [city])
  useEffect(() => {
    const q = text.trim()
    if (q.length < 2) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      api.cities(q, ctrl.signal).then(setFound, () => setFound([]))
    }, 350)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [text])
  // fewer than two letters: no suggestions (the last ones are not shown, nothing is asked)
  const shown = text.trim().length >= 2 ? found : []

  if (city) {
    return (
      <div className="space-y-1">
        <span className="label block">{label}</span>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span className="font-bold">{cityLabel(city)}</span>
          <button
            ref={changeButton}
            type="button"
            aria-label={t('europe.form.changeCity', { label })}
            className="min-h-11 text-primary underline underline-offset-2"
            onClick={() => {
              focusNext.current = 'input'
              onPick(null)
            }}
          >
            {t('europe.form.change')}
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-1">
      <label className="block space-y-1">
        <span className="label block">{label}</span>
        <input
          ref={input}
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setFound([]) // the last suggestions belong to the old text
          }}
          placeholder={t('europe.form.cityPlaceholder')}
          autoComplete="off"
          className="min-h-11 w-full rounded-md border-2 border-line bg-bg px-3"
        />
      </label>
      <p className="sr-only" aria-live="polite">
        {text.trim().length >= 2 ? t('europe.form.found', { count: shown.length }) : ''}
      </p>
      {shown.length > 0 && (
        <ul className="divide-y divide-line rounded-md border-2 border-line" aria-label={t('europe.form.suggestions')}>
          {shown.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="min-h-11 w-full px-3 text-left hover:bg-primary-soft"
                onClick={() => {
                  focusNext.current = 'change'
                  onPick(c)
                  setText('')
                  setFound([])
                }}
              >
                {cityLabel(c)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export const cityLabel = (c: City) => `${c.name}, ${c.country}${c.region ? ` · ${c.region}` : ''}`
