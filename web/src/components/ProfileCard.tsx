import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { City } from '../api/types'
import { navigate } from '../lib/router'
import { PROFILE_COUNTRIES, saveProgress, setProfile, useProgress, type ProfileCountry } from '../lib/progress'
import { shortDay } from '../lib/time'
import { CityPicker } from './CityPicker'
import { Button, Card } from './ui'

/**
 * "My profile" (D12): the country, the study city and period - all optional. Filled, the app is set up for them: the
 * search starts from the city, the map opens there, "the first 30 days" follow the country. Empty - Germany, as before.
 */
export function ProfileCard() {
  const { t, i18n } = useTranslation()
  const progress = useProgress()
  const profile = progress.profile
  const [editing, setEditing] = useState(false)
  const country = (cc: string) => new Intl.DisplayNames([i18n.language], { type: 'region' }).of(cc) ?? cc

  return (
    <section aria-labelledby="profile-title" id="profile">
      <Card className="space-y-3 p-5">
        <h2 id="profile-title" className="text-[17px] leading-[22px] font-medium">
          {t('profile.title')}
        </h2>
        {!profile || editing ? (
          <ProfileForm
            initial={profile}
            onSave={(next) => {
              saveProgress(setProfile(progress, next))
              setEditing(false)
            }}
            onCancel={profile ? () => setEditing(false) : undefined}
          />
        ) : (
          <>
            <dl className="space-y-1 text-[15px]">
              <div className="flex gap-2">
                <dt className="text-ink-muted">{t('profile.country')}:</dt>
                <dd className="font-semibold">{country(profile.country)}</dd>
              </div>
              {profile.city && (
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{t('profile.city')}:</dt>
                  <dd className="font-semibold">{profile.city.name}</dd>
                </div>
              )}
              {(profile.from || profile.to) && (
                <div className="flex gap-2">
                  <dt className="text-ink-muted">{t('profile.period')}:</dt>
                  <dd className="font-semibold">
                    {profile.from ? shortDay(profile.from) : '…'} – {profile.to ? shortDay(profile.to) : '…'}
                  </dd>
                </div>
              )}
            </dl>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              {t('profile.edit')}
            </Button>
          </>
        )}
      </Card>
    </section>
  )
}

type Draft = { country: ProfileCountry; city?: { name: string; lat: number; lon: number; country?: string }; from?: string; to?: string }

function ProfileForm({ initial, onSave, onCancel }: { initial?: Draft; onSave: (p: Draft) => void; onCancel?: () => void }) {
  const { t, i18n } = useTranslation()
  const [country, setCountry] = useState<ProfileCountry>(initial?.country ?? 'DE')
  const [city, setCity] = useState<City | null>(
    initial?.city
      ? { id: `profile:${initial.city.name}`, name: initial.city.name, country: initial.city.country ?? initial.country, lat: initial.city.lat, lon: initial.city.lon }
      : null,
  )
  const [from, setFrom] = useState(initial?.from ?? '')
  const [to, setTo] = useState(initial?.to ?? '')
  const names = new Intl.DisplayNames([i18n.language], { type: 'region' })
  const field = 'min-h-11 w-full rounded-md border-2 border-line bg-bg px-3 font-bold'
  const badPeriod = Boolean(from && to && to < from)
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        onSave({
          country,
          ...(city ? { city: { name: city.name, lat: city.lat, lon: city.lon, country: city.country } } : {}),
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
        })
      }}
    >
      <p className="text-[13px] leading-[18px] text-ink-muted">{t('profile.intro')}</p>
      <label className="block space-y-1">
        <span className="label block">{t('profile.country')}</span>
        <select value={country} onChange={(e) => setCountry(e.target.value as ProfileCountry)} className={field}>
          {PROFILE_COUNTRIES.map((cc) => (
            <option key={cc} value={cc}>
              {names.of(cc) ?? cc}
            </option>
          ))}
        </select>
      </label>
      <CityPicker
        label={t('profile.city')}
        city={city}
        onPick={(picked) => {
          setCity(picked)
          // a city of a country the app knows sets the country too
          if (picked && (PROFILE_COUNTRIES as readonly string[]).includes(picked.country)) setCountry(picked.country as ProfileCountry)
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="label block">{t('profile.from')}</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} />
        </label>
        <label className="block space-y-1">
          <span className="label block">{t('profile.to')}</span>
          <input
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            aria-invalid={badPeriod || undefined}
            aria-describedby={badPeriod ? 'profile-period-error' : undefined}
            className={field}
          />
        </label>
      </div>
      {badPeriod && (
        <p id="profile-period-error" role="alert" className="text-[13px] font-semibold text-danger-strong">
          {t('profile.badPeriod')}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={badPeriod}>
          {t('profile.save')}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            {t('profile.cancel')}
          </Button>
        )}
      </div>
    </form>
  )
}

/** The hint where it matters (search, the first 30 days): the app can be set up for your country and city. */
export function ProfileHint() {
  const { t } = useTranslation()
  const progress = useProgress()
  if (progress.profile) return null
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-primary-soft px-3 py-2 text-[13px] leading-[18px] text-primary-strong">
      <span>{t('profile.hint')}</span>
      <button type="button" className="min-h-11 font-bold underline underline-offset-2" onClick={() => navigate({ name: 'progress' })}>
        {t('profile.hintButton')}
      </button>
    </p>
  )
}
