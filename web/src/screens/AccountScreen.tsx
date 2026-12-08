import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { accountApi, ApiError } from '../api/client'
import { Wander } from '../components/Wander'
import { Button, Card, ScreenTitle } from '../components/ui'
import {
  deleteAccount,
  googleUrl,
  login,
  logout,
  recover,
  refreshUser,
  register,
  takeNotice,
  useAccount,
  type AccountState,
} from '../lib/account'
import { navigate } from '../lib/router'

/** The account: sign in, sign up, a forgotten password - or, signed in, the sync, sign-out, password, deletion. */
export function AccountScreen() {
  const { t } = useTranslation()
  const account = useAccount()
  // A note from Google's sign-in (?auth=...), once.
  const [notice] = useState(takeNotice)
  // The recovery code after sign-up or recovery - shown before anything else, it is never shown again.
  const [code, setCode] = useState<string | null>(null)

  return (
    <div className="mx-auto max-w-[440px] space-y-4">
      <ScreenTitle>{t('account.title')}</ScreenTitle>
      {notice && t(`account.notice.${notice}`, { defaultValue: '' }) && (
        <p role="status" className="rounded-md border-2 border-accent bg-surface p-3 text-[13px] leading-[18px] font-semibold">
          {t(`account.notice.${notice}`)}
        </p>
      )}
      {code ? (
        <RecoveryCode code={code} onDone={() => setCode(null)} />
      ) : account.status === 'loading' ? (
        <p className="text-ink-muted">{t('account.loading')}</p>
      ) : account.status === 'off' ? (
        <p className="text-ink-muted">{t('account.off')}</p>
      ) : account.status === 'out' ? (
        <SignIn google={account.google} onCode={setCode} />
      ) : (
        <SignedIn account={account} onCode={setCode} />
      )}
    </div>
  )
}

// ---- pieces -----------------------------------------------------------------------------------------

const inputClass = 'min-h-12 w-full rounded-md border-2 border-line bg-bg px-3 aria-[invalid=true]:border-danger-strong'

function Field(props: { label: string; type?: string; value: string; onChange: (v: string) => void; autoComplete: string; hint?: string; invalid?: boolean; required?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const secret = props.type === 'password'
  // A password can be shown to check what was typed - especially at sign-up, where a typo locks the user out.
  const [shown, setShown] = useState(false)
  const input = (
    <input
      id={id}
      type={secret && shown ? 'text' : (props.type ?? 'text')}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      autoComplete={props.autoComplete}
      required={props.required ?? true}
      aria-invalid={props.invalid}
      aria-describedby={props.hint ? `${id}-hint` : undefined}
      className={secret ? `${inputClass} pr-12` : inputClass}
      {...(secret && { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false })}
    />
  )
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="label block">
        {props.label}
      </label>
      {secret ? (
        <div className="relative">
          {input}
          <button
            type="button"
            onClick={() => setShown((s) => !s)}
            aria-label={shown ? t('account.hidePassword') : t('account.showPassword')}
            aria-pressed={shown}
            aria-controls={id}
            className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-md text-ink-muted hover:text-primary"
          >
            <EyeIcon crossed={shown} />
          </button>
        </div>
      ) : (
        input
      )}
      {props.hint && (
        <p id={`${id}-hint`} className="text-[12px] text-ink-muted">
          {props.hint}
        </p>
      )}
    </div>
  )
}

/** An eye: open - "show the password", crossed - "hide it again". */
function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {crossed && <path d="M3 3l18 18" />}
    </svg>
  )
}

/** A form that shows the server's answer as a translated message and keeps its button busy while it waits. */
function useAction() {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'other'
      setError(t(`account.errors.${code}`, { defaultValue: t('account.errors.other') }))
    } finally {
      setBusy(false)
    }
  }
  const message = error && (
    <p role="alert" className="text-[13px] font-semibold text-danger-strong">
      {error}
    </p>
  )
  return { busy, run, message, setError }
}

const submit = (run: () => void) => (e: FormEvent) => {
  e.preventDefault()
  run()
}

function SignIn({ google, onCode }: { google: boolean; onCode: (code: string) => void }) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'login' | 'register' | 'recover'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const { busy, run, message, setError } = useAction()
  const done = () => navigate({ name: 'progress' })
  const switchTo = (m: typeof mode) => {
    setMode(m)
    setError(null)
  }

  if (mode === 'recover') {
    return (
      <Card as="section" className="space-y-4 p-5">
        <h2 className="text-[17px] leading-[22px] font-medium">{t('account.recover.title')}</h2>
        <p className="text-[13px] leading-[18px] text-ink-muted">{t('account.recover.text')}</p>
        <form className="space-y-3" onSubmit={submit(() => run(async () => onCode(await recover({ email, recoveryCode, newPassword: password }))))}>
          <Field label={t('account.email')} type="email" value={email} onChange={setEmail} autoComplete="email" />
          <Field label={t('account.recover.code')} value={recoveryCode} onChange={setRecoveryCode} autoComplete="one-time-code" />
          <Field label={t('account.recover.newPassword')} type="password" value={password} onChange={setPassword} autoComplete="new-password" hint={t('account.passwordHint')} />
          {message}
          <Button type="submit" className="w-full" disabled={busy}>
            {t('account.recover.submit')}
          </Button>
        </form>
        <button type="button" className="text-[13px] font-semibold text-primary underline" onClick={() => switchTo('login')}>
          {t('account.recover.back')}
        </button>
      </Card>
    )
  }

  const registering = mode === 'register'
  return (
    <>
      <div className="flex items-center gap-3">
        <Wander mood="happy" size={72} />
        <p className="text-[15px] leading-[20px]">{t('account.pitch')}</p>
      </div>
      <Card as="section" className="space-y-4 p-5">
        <div role="tablist" className="grid grid-cols-2 gap-1 rounded-full bg-surface-alt p-1">
          {(['login', 'register'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => switchTo(m)}
              className={`min-h-11 rounded-full font-bold ${mode === m ? 'bg-surface text-primary shadow-sm' : 'text-ink-muted'}`}
            >
              {t(`account.${m}`)}
            </button>
          ))}
        </div>
        <form
          className="space-y-3"
          onSubmit={submit(() =>
            run(async () => {
              if (registering) onCode(await register({ email, password, name: name || undefined }))
              else {
                await login({ email, password })
                done()
              }
            }),
          )}
        >
          {registering && <Field label={t('account.name')} value={name} onChange={setName} autoComplete="nickname" required={false} />}
          <Field label={t('account.email')} type="email" value={email} onChange={setEmail} autoComplete="email" />
          <Field
            label={t('account.password')}
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete={registering ? 'new-password' : 'current-password'}
            hint={registering ? t('account.passwordHint') : undefined}
          />
          {message}
          <Button type="submit" className="w-full" disabled={busy}>
            {registering ? t('account.submitRegister') : t('account.submitLogin')}
          </Button>
        </form>
        {!registering && (
          <button type="button" className="text-[13px] font-semibold text-primary underline" onClick={() => switchTo('recover')}>
            {t('account.forgot')}
          </button>
        )}
        {google && (
          <>
            <p className="text-center text-[13px] text-ink-muted">{t('account.or')}</p>
            <a href={googleUrl('/account')} className="flex min-h-12 items-center justify-center rounded-full border-2 border-line bg-surface font-bold hover:bg-surface-alt">
              {t('account.google')}
            </a>
          </>
        )}
        <p className="text-[12px] text-ink-muted">{t('account.pitchSaved')}</p>
      </Card>
    </>
  )
}

function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  return (
    <Card as="section" className="space-y-4 p-5">
      <h2 className="text-[17px] leading-[22px] font-medium">{t('account.code.title')}</h2>
      <p className="text-[13px] leading-[18px] text-ink-muted">{t('account.code.text')}</p>
      <p className="rounded-md bg-surface-alt p-4 text-center font-mono text-[22px] font-bold tracking-wider select-all" data-testid="recovery-code">
        {code}
      </p>
      <Button
        variant="secondary"
        className="w-full"
        onClick={() =>
          void navigator.clipboard?.writeText(code).then(
            () => setCopied(true),
            () => undefined,
          )
        }
      >
        {copied ? t('account.code.copied') : t('account.code.copy')}
      </Button>
      <label className="flex items-center gap-3 font-semibold">
        <input type="checkbox" className="size-5" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        {t('account.code.saved')}
      </label>
      <Button
        className="w-full"
        disabled={!saved}
        onClick={() => {
          onDone()
          navigate({ name: 'progress' })
        }}
      >
        {t('account.code.continue')}
      </Button>
    </Card>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card as="section" className="space-y-3 p-5">
      <h2 className="text-[17px] leading-[22px] font-medium">{title}</h2>
      {children}
    </Card>
  )
}

function SignedIn({ account, onCode }: { account: Extract<AccountState, { status: 'in' }>; onCode: (code: string) => void }) {
  const { t } = useTranslation()
  const { user } = account
  const out = useAction()
  return (
    <>
      <Card as="section" className="space-y-3 p-5">
        <p className="font-bold break-all">{user.name ? `${user.name} · ${user.email}` : t('account.signedIn', { email: user.email })}</p>
        <p role="status" className="text-[13px] text-ink-muted">
          {t(`account.sync.${account.sync}`)}
        </p>
        {out.message}
        <div className="flex flex-wrap gap-2">
          <Button disabled={out.busy} onClick={() => out.run(() => logout().then(() => navigate({ name: 'progress' })))}>
            {t('account.logout')}
          </Button>
          <Button variant="secondary" disabled={out.busy} onClick={() => out.run(() => logout(true).then(() => navigate({ name: 'progress' })))}>
            {t('account.logoutEverywhere')}
          </Button>
        </div>
      </Card>
      <PasswordSection hasPassword={user.hasPassword} onCode={onCode} />
      <NewCodeSection hasPassword={user.hasPassword} onCode={onCode} />
      <DeleteSection hasPassword={user.hasPassword} />
    </>
  )
}

function PasswordSection({ hasPassword, onCode }: { hasPassword: boolean; onCode: (code: string) => void }) {
  const { t } = useTranslation()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [changed, setChanged] = useState(false)
  const { busy, run, message } = useAction()
  return (
    <Section title={t('account.passwordForm.title')}>
      <form
        className="space-y-3"
        onSubmit={submit(() =>
          run(async () => {
            const { recoveryCode } = await accountApi.password({ current: hasPassword ? current : undefined, next })
            await refreshUser()
            setCurrent('')
            setNext('')
            setChanged(true)
            if (recoveryCode) onCode(recoveryCode)
          }),
        )}
      >
        {hasPassword && <Field label={t('account.passwordForm.current')} type="password" value={current} onChange={setCurrent} autoComplete="current-password" />}
        <Field label={t('account.passwordForm.next')} type="password" value={next} onChange={setNext} autoComplete="new-password" hint={t('account.passwordHint')} />
        {message}
        {changed && <p role="status" className="text-[13px] font-semibold">{t('account.passwordForm.changed')}</p>}
        <Button type="submit" variant="secondary" disabled={busy}>
          {hasPassword ? t('account.passwordForm.change') : t('account.passwordForm.set')}
        </Button>
      </form>
    </Section>
  )
}

function NewCodeSection({ hasPassword, onCode }: { hasPassword: boolean; onCode: (code: string) => void }) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const { busy, run, message } = useAction()
  return (
    <Section title={t('account.newCode.title')}>
      <p className="text-[13px] leading-[18px] text-ink-muted">{t('account.newCode.text')}</p>
      <form className="space-y-3" onSubmit={submit(() => run(async () => onCode((await accountApi.recoveryCode(hasPassword ? password : undefined)).recoveryCode)))}>
        {hasPassword && <Field label={t('account.confirmPassword')} type="password" value={password} onChange={setPassword} autoComplete="current-password" />}
        {message}
        <Button type="submit" variant="secondary" disabled={busy}>
          {t('account.newCode.button')}
        </Button>
      </form>
    </Section>
  )
}

function DeleteSection({ hasPassword }: { hasPassword: boolean }) {
  const { t } = useTranslation()
  const [asked, setAsked] = useState(false)
  const [password, setPassword] = useState('')
  const { busy, run, message } = useAction()
  return (
    <Section title={t('account.remove.title')}>
      <p className="text-[13px] leading-[18px] text-ink-muted">{t('account.remove.text')}</p>
      {!asked ? (
        <Button variant="secondary" onClick={() => setAsked(true)}>
          {t('account.remove.button')}
        </Button>
      ) : (
        <form className="space-y-3" onSubmit={submit(() => run(() => deleteAccount(hasPassword ? password : undefined).then(() => navigate({ name: 'progress' }))))}>
          {hasPassword && <Field label={t('account.confirmPassword')} type="password" value={password} onChange={setPassword} autoComplete="current-password" />}
          {message}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-12 items-center justify-center rounded-full bg-danger-strong px-6 font-bold text-on-primary disabled:opacity-50"
            >
              {t('account.remove.confirm')}
            </button>
            <Button variant="secondary" onClick={() => setAsked(false)}>
              {t('account.remove.cancel')}
            </Button>
          </div>
        </form>
      )}
    </Section>
  )
}
