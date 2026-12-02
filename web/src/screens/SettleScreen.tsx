import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import type { PlannedStep, WeekAnswer } from '../api/types'
import { ProfileHint } from '../components/ProfileCard'
import { Wander } from '../components/Wander'
import { Button, Card, Chip, ScreenTitle } from '../components/ui'
import { currentProgress, profileCountry, saveProgress, setSettlingProfile, toggleSettlingStep, useProgress, type SettlingProfile } from '../lib/progress'
import { addDays, shortDay, todayBerlin } from '../lib/time'

/**
 * "The first 30 days": the settling-in steps in the order the server's graph gives (docs/settling.md), each with its
 * deadline and why it is due then. The ticks live in the progress - signed in, on every device.
 */
export function SettleScreen() {
  const { t } = useTranslation()
  const progress = useProgress()
  const profile = progress.settling?.profile
  const [editing, setEditing] = useState(false)

  return (
    <div className="mx-auto max-w-[720px] space-y-4">
      <ScreenTitle sub={t('settle.sub')}>{t('settle.title')}</ScreenTitle>
      <ProfileHint />
      {!profile || editing ? (
        <ProfileForm
          initial={profile}
          onSave={(p) => {
            saveProgress(setSettlingProfile(progress, p))
            setEditing(false)
          }}
          onCancel={profile ? () => setEditing(false) : undefined}
        />
      ) : (
        <Plan profile={profile} onEdit={() => setEditing(true)} />
      )}
    </div>
  )
}

// ---- the profile ------------------------------------------------------------------------------------

function ProfileForm({ initial, onSave, onCancel }: { initial?: SettlingProfile; onSave: (p: SettlingProfile) => void; onCancel?: () => void }) {
  const { t } = useTranslation()
  const today = todayBerlin()
  // the start of the studies from the profile (D12), else today
  const [arrival, setArrival] = useState(initial?.arrival ?? currentProgress().profile?.from ?? today)
  const [semesterStart, setSemesterStart] = useState(initial?.semesterStart ?? addDays(currentProgress().profile?.from ?? today, 14))
  const [citizenship, setCitizenship] = useState<SettlingProfile['citizenship']>(initial?.citizenship ?? 'non_eu')
  const [visaEnd, setVisaEnd] = useState(initial?.visaEnd ?? '')
  const [erasmus, setErasmus] = useState(initial?.erasmus ?? true)
  const date = 'min-h-11 w-full rounded-md border-2 border-line bg-bg px-3 font-bold'

  return (
    <Card as="section" className="p-5">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ arrival, semesterStart, citizenship, erasmus, ...(citizenship === 'non_eu' && visaEnd ? { visaEnd } : {}) })
        }}
      >
        <h2 className="text-[17px] leading-[22px] font-medium">{t('settle.form.title')}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="label block">{t('settle.form.arrival')}</span>
            <input type="date" required value={arrival} onChange={(e) => setArrival(e.target.value)} className={date} />
          </label>
          <label className="block space-y-1">
            <span className="label block">{t('settle.form.semesterStart')}</span>
            <input type="date" required value={semesterStart} onChange={(e) => setSemesterStart(e.target.value)} className={date} />
          </label>
        </div>
        <fieldset className="space-y-2">
          <legend className="label mb-1">{t('settle.form.citizenship')}</legend>
          {(['eu', 'non_eu'] as const).map((c) => (
            <label key={c} className="flex min-h-11 items-center gap-3">
              <input type="radio" name="citizenship" className="size-5" checked={citizenship === c} onChange={() => setCitizenship(c)} />
              {t(c === 'eu' ? 'settle.form.eu' : 'settle.form.nonEu')}
            </label>
          ))}
        </fieldset>
        {citizenship === 'non_eu' && (
          <label className="block space-y-1">
            <span className="label block">{t('settle.form.visaEnd')}</span>
            <input type="date" value={visaEnd} onChange={(e) => setVisaEnd(e.target.value)} aria-describedby="visa-hint" className={date} />
            <span id="visa-hint" className="block text-[12px] text-ink-muted">
              {t('settle.form.visaEndHint')}
            </span>
          </label>
        )}
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5" checked={erasmus} onChange={(e) => setErasmus(e.target.checked)} />
          {t('settle.form.erasmus')}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{t('settle.form.save')}</Button>
          {onCancel && (
            <Button variant="secondary" onClick={onCancel}>
              {t('settle.form.cancel')}
            </Button>
          )}
        </div>
      </form>
    </Card>
  )
}

// ---- the plan ---------------------------------------------------------------------------------------

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ok'; steps: PlannedStep[] }

/** The plan of a profile from the server; an answer counts only for the request it belongs to (`key`). */
function usePlan(profile: SettlingProfile) {
  const [attempt, setAttempt] = useState(0)
  const progress = useProgress()
  const country = profileCountry(progress)
  const studyEnd = progress.profile?.to
  const key = JSON.stringify([profile.arrival, profile.semesterStart, profile.citizenship, profile.visaEnd, profile.erasmus, country, studyEnd, attempt])
  const [answer, setAnswer] = useState<{ key: string; load: Load } | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    api.settlingPlan(profile, { country, studyEnd }, ctrl.signal).then(
      (steps) => setAnswer({ key, load: { status: 'ok', steps } }),
      (err: Error) => err.name !== 'AbortError' && setAnswer({ key, load: { status: 'error' } }),
    )
    return () => ctrl.abort()
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const load: Load = answer?.key === key ? answer.load : { status: 'loading' }
  return { load, retry: () => setAttempt((a) => a + 1) }
}

function Plan({ profile, onEdit }: { profile: SettlingProfile; onEdit: () => void }) {
  const { t } = useTranslation()
  const progress = useProgress()
  const { load, retry } = usePlan(profile)
  const done = (id: string) => progress.settling?.steps[id]?.done === true
  const title = (id: string) => t(`settle.steps.${id}.title`)

  if (load.status === 'loading') return <p className="text-ink-muted">{t('settle.loading')}</p>
  if (load.status === 'error') {
    return (
      <div className="space-y-3">
        <p role="alert">{t('settle.failed')}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={retry}>
            {t('settle.retry')}
          </Button>
          {/* A profile the server refuses (an edited date) must not lock the screen. */}
          <Button variant="secondary" onClick={onEdit}>
            {t('settle.edit')}
          </Button>
        </div>
      </div>
    )
  }

  const steps = load.steps
  const finished = steps.filter((s) => done(s.id)).length
  const next = steps.find((s) => !done(s.id))
  const today = todayBerlin()

  return (
    <>
      <Card as="section" className="flex items-center gap-4 p-4">
        <Wander mood={next ? 'happy' : 'celebrating'} size={72} />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-bold">{t('settle.done', { done: finished, total: steps.length })}</p>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={finished} aria-label={t('settle.done', { done: finished, total: steps.length })} className="h-3 overflow-hidden rounded-full bg-surface-alt">
            <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${(finished / steps.length) * 100}%` }} />
          </div>
          <p className="text-[13px] leading-[18px] text-ink-muted">
            {next ? t('settle.next', { step: title(next.id) }) : t('settle.allDone')}
          </p>
        </div>
      </Card>

      <ol className="space-y-3">
        {steps.map((s) => {
          const isDone = done(s.id)
          const waiting = s.needs.filter((n) => !done(n))
          const overdue = !isDone && s.due < today
          // The step that pulled this deadline earlier: one that needs this step and is due on the same day.
          const puller = s.pulled ? steps.find((o) => o.needs.includes(s.id) && o.due === s.due) : undefined
          return (
            <li key={s.id}>
              <Card className={`flex gap-3 p-4 ${isDone ? 'opacity-70' : ''}`}>
                <button
                  type="button"
                  aria-pressed={isDone}
                  aria-label={`${isDone ? t('settle.unmark') : t('settle.mark')}: ${title(s.id)}`}
                  onClick={() => saveProgress(toggleSettlingStep(progress, s.id))}
                  className={`grid size-11 shrink-0 place-items-center rounded-full border-2 text-[20px] font-bold
                    ${isDone ? 'border-success bg-success text-on-primary' : 'border-line bg-surface hover:border-primary'}`}
                >
                  {isDone ? '✓' : ''}
                </button>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h3 className={`font-bold ${isDone ? 'line-through decoration-2' : ''}`}>{title(s.id)}</h3>
                  <p className="text-[13px] leading-[18px] text-ink-muted">{t(`settle.steps.${s.id}.text`)}</p>
                  <div className="flex flex-wrap items-center gap-2 text-[13px] leading-[18px]">
                    <Chip tone={s.kind === 'law' ? 'accent' : s.kind === 'programme' ? 'primary' : 'neutral'} title={t(`settle.kindHint.${s.kind}`)}>
                      {t(`settle.kind.${s.kind}`)}
                    </Chip>
                    <span className={overdue ? 'font-bold text-danger-strong' : 'font-semibold'}>
                      {overdue ? t('settle.overdue', { day: shortDay(s.due) }) : t('settle.due', { day: shortDay(s.due) })}
                    </span>
                    {s.source && (
                      <a href={s.source} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
                        {t('settle.source')}
                      </a>
                    )}
                  </div>
                  {!isDone && puller && <p className="text-[12px] text-ink-muted">{t('settle.pulled', { step: title(puller.id) })}</p>}
                  {!isDone && waiting.length > 0 && (
                    <p className="text-[12px] text-ink-muted">{t('settle.waiting', { steps: waiting.map(title).join(', ') })}</p>
                  )}
                </div>
              </Card>
            </li>
          )
        })}
      </ol>

      {next && <Week profile={profile} done={steps.filter((s) => done(s.id)).map((s) => s.id)} title={title} />}

      <p className="text-[12px] text-ink-muted">{t('settle.guide')}</p>
      <Button variant="secondary" onClick={onEdit}>
        {t('settle.edit')}
      </Button>
    </>
  )
}

// ---- the week ---------------------------------------------------------------------------------------

type WeekLoad = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ok'; answer: WeekAnswer; done: string; lang: string }

/**
 * The next seven days, laid out by the AI and checked by the server (or by the rules when the AI cannot help).
 * Asked on a tap - an AI call is not made just by opening the screen. Ticks made since → "Оновити план".
 */
function Week({ profile, done, title }: { profile: SettlingProfile; done: string[]; title: (id: string) => string }) {
  const { t, i18n } = useTranslation()
  const [load, setLoad] = useState<WeekLoad>({ status: 'idle' })
  const doneKey = done.join(',')
  const ask = () => {
    setLoad({ status: 'loading' })
    api.settlingWeek(profile, { country: profileCountry(currentProgress()), studyEnd: currentProgress().profile?.to }, done, i18n.language).then(
      (answer) => setLoad({ status: 'ok', answer, done: doneKey, lang: i18n.language }),
      () => setLoad({ status: 'error' }),
    )
  }
  // Ticked since, or another language now: the plan's tips are worth asking again.
  const stale = load.status === 'ok' && (load.done !== doneKey || load.lang !== i18n.language)
  return (
    <section aria-labelledby="week">
      <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="week" className="text-[17px] leading-[22px] font-medium">
          {t('settle.week.title')}
        </h2>
        {/* Stays while loading (disabled), so a keyboard's focus is not lost. */}
        <Button
          variant={load.status === 'ok' && !stale ? 'secondary' : 'primary'}
          onClick={ask}
          disabled={load.status === 'loading'}
          aria-busy={load.status === 'loading'}
        >
          {load.status === 'ok' ? t('settle.week.again') : t('settle.week.ask')}
        </Button>
      </div>
      {load.status === 'idle' && <p className="text-[13px] leading-[18px] text-ink-muted">{t('settle.week.intro')}</p>}
      {load.status === 'loading' && (
        <p role="status" className="text-ink-muted">
          {t('settle.week.loading')}
        </p>
      )}
      {load.status === 'error' && <p role="alert">{t('settle.week.failed')}</p>}
      {load.status === 'ok' && (
        <>
          {stale && <p className="text-[13px] font-semibold">{t('settle.week.stale')}</p>}
          {load.answer.ai.status === 'not_yet' ? (
            <p className="text-[13px] text-ink-muted">{t('settle.week.notYet', { day: shortDay(profile.arrival) })}</p>
          ) : load.answer.ai.status === 'infeasible' ? (
            <p className="text-[13px] font-semibold">{t('settle.week.tooMuch')}</p>
          ) : (
            load.answer.by === 'rules' && <p className="text-[13px] text-ink-muted">{t('settle.week.byRules')}</p>
          )}
          {load.answer.week.line && (
            <div className="flex items-center gap-3">
              <Wander mood="happy" size={56} />
              <p className="font-semibold">{load.answer.week.line}</p>
            </div>
          )}
          <ol className="space-y-3">
            {load.answer.week.days.map((d) => (
              <li key={d.date} className="space-y-1 border-l-4 border-primary-soft pl-3">
                <h3 className="font-bold">{shortDay(d.date)}</h3>
                <ul className="list-disc pl-5 text-[15px] leading-[20px]">
                  {d.steps.map((id) => (
                    <li key={id} className={done.includes(id) ? 'text-ink-muted line-through' : ''}>
                      {title(id)}
                    </li>
                  ))}
                </ul>
                {d.tip && <p className="text-[13px] leading-[18px] text-ink-muted">{d.tip}</p>}
              </li>
            ))}
          </ol>
        </>
      )}
      </Card>
    </section>
  )
}
