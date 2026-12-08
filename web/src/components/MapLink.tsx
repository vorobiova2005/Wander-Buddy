import { useTranslation } from 'react-i18next'
import { mapsUrl } from '../lib/maps'

/** "На мапі ↗" - the point in Google Maps; the label tells a screen reader which place it is. */
export function MapLink({ point, label, className = '' }: { point: { lat: number; lon: number }; label: string; className?: string }) {
  const { t } = useTranslation()
  return (
    <a
      href={mapsUrl(point)}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      className={`inline-flex min-h-8 items-center gap-1 text-[13px] font-semibold text-primary underline ${className}`}
    >
      {t('maps.open')}
      <span aria-hidden>↗</span>
    </a>
  )
}
