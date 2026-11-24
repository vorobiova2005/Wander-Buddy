import { useTranslation } from 'react-i18next'
import { gadgetsAt, levelOf, totalXp, useProgress, type Gadget } from '../lib/progress'
import { wearing, type WanderMood } from './wanderArt'

export type { WanderMood }

type Props = {
  mood: WanderMood
  /** Height in px; the width follows the 200 × 260 drawing. */
  size?: number
  /** A gentle bob - off for people who asked the system for less motion (index.css). */
  animated?: boolean
  className?: string
  /** What he wears; by default the gadgets of the player's level. */
  gadgets?: readonly Gadget[]
}

/**
 * Вандер in one of his 11 moods, with the gadgets earned so far. The art is our own constant markup (wanderArt.ts),
 * never user data.
 */
export function Wander({ mood, size = 120, animated = true, className = '', gadgets }: Props) {
  const { t } = useTranslation()
  const progress = useProgress()
  const worn = gadgets ?? gadgetsAt(levelOf(totalXp(progress)).level)
  return (
    <svg
      role="img"
      aria-label={t(`wander.alt.${mood}`)}
      data-mood={mood}
      data-gadgets={worn.join(' ') || undefined}
      viewBox="0 0 200 260"
      width={(size * 200) / 260}
      height={size}
      fill="none"
      className={`shrink-0 overflow-visible ${animated ? 'motion-safe:animate-bob' : ''} ${className}`}
      dangerouslySetInnerHTML={{ __html: wearing(mood, worn) }}
    />
  )
}

/** Вандер with a speech bubble, as in the "Репліка Вандера" component. */
export function WanderSays({
  mood,
  line,
  size = 120,
  artClassName = '',
}: {
  mood: WanderMood
  line: string
  size?: number
  /** Responsive size classes for the drawing (they win over `size`). */
  artClassName?: string
}) {
  return (
    <div className="flex items-center gap-3">
      <Wander mood={mood} size={size} className={artClassName} />
      <p
        key={line}
        className="relative max-w-sm flex-1 rounded-md border-2 border-ink bg-surface px-4 py-3 motion-safe:animate-fade
          before:absolute before:top-1/2 before:-left-[9px] before:size-4 before:-translate-y-1/2 before:rotate-45
          before:border-b-2 before:border-l-2 before:border-ink before:bg-surface before:content-['']"
      >
        {line}
      </p>
    </div>
  )
}
