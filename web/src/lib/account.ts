import { useSyncExternalStore } from 'react'
import { accountApi, ApiError } from '../api/client'
import type { AccountUser } from '../api/types'
import { cleanProgress, currentProgress, mergeProgress, onLocalChange, resetProgress, sameProgress, saveProgress } from './progress'

/**
 * The account in the browser: who is signed in, and the progress kept in step with the server.
 * The session itself is an HttpOnly cookie - no token is ever in this code or in localStorage.
 *
 * Sync: on sign-in the account's progress and this browser's are merged (a guest's quests move into the account);
 * every tick is sent a moment later; another device saved meanwhile → its progress is merged in and sent again
 * (lib/progress.ts `mergeProgress`). Signing out sends what is left, then clears this browser.
 */

/** `failed` - the server refuses this progress (not a network problem): not tried again by itself. */
export type Sync = 'saving' | 'saved' | 'offline' | 'failed'

export type AccountState =
  | { status: 'loading' }
  /** This server has no accounts (no database): the app works as before. */
  | { status: 'off' }
  | { status: 'out'; google: boolean }
  | { status: 'in'; user: AccountUser; google: boolean; sync: Sync }

let state: AccountState = { status: 'loading' }
const listeners = new Set<() => void>()
function set(next: AccountState) {
  state = next
  listeners.forEach((l) => l())
}

export function useAccount(): AccountState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => state,
    () => state,
  )
}

/** A note Google's sign-in left in the URL (`?auth=password_cleared`, `google_failed`, ...), shown once. */
let notice: string | null = null
export const takeNotice = () => {
  const n = notice
  notice = null
  return n
}

let google = false

/** Once, when the app starts. */
export async function loadAccount(): Promise<void> {
  if (typeof window !== 'undefined') notice = new URLSearchParams(window.location.search).get('auth')
  try {
    const me = await accountApi.me()
    google = me.methods.google
    if (me.user) await signedIn(me.user)
    else set({ status: 'out', google })
  } catch (err) {
    // No accounts on this server (404): the app works without them, as in the coursework.
    set({ status: 'off' })
    // The server did not answer: a signed-in player must not stay "off" for the whole visit - ask again.
    if (!(err instanceof ApiError && err.code === 'not_found')) setTimeout(() => void loadAccount(), 30_000)
  }
}

// ---- sync -------------------------------------------------------------------------------------------

let revision = 0
let running: Promise<void> | null = null
let again = false
let soon: ReturnType<typeof setTimeout> | undefined

const setSync = (sync: Sync) => {
  if (state.status === 'in' && state.sync !== sync) set({ ...state, sync })
}

/** One send; on a conflict merges the newer progress in and sends again. True when the server has it all. */
async function sendOnce(): Promise<boolean> {
  try {
    for (let tries = 0; ; tries++) {
      try {
        revision = (await accountApi.saveProgress(currentProgress(), revision)).revision
        return true
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'conflict' && err.body) || tries >= 4) throw err
        revision = Number(err.body.revision)
        saveProgress(mergeProgress(cleanProgress(err.body.data), currentProgress()), true)
      }
    }
  } catch (err) {
    if (err instanceof ApiError && err.code === 'unauthorized') {
      // The session ended elsewhere ("sign out everywhere", a new password): this browser keeps its progress.
      set({ status: 'out', google })
    } else if (err instanceof ApiError && err.code === 'network') {
      setSync('offline')
      clearTimeout(soon)
      soon = setTimeout(() => void push(), 30_000)
    } else {
      setSync('failed')
    }
    return false
  }
}

/**
 * Sends this browser's progress - one send at a time; a change made during a send is sent right after it.
 * The promise settles only when nothing is left to send (or sending failed): sign-out waits for exactly that.
 */
function push(): Promise<void> {
  clearTimeout(soon)
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    setSync('saving')
    try {
      let ok: boolean
      do {
        again = false
        ok = await sendOnce()
      } while (ok && again && state.status === 'in')
      if (ok) setSync('saved')
    } finally {
      running = null
    }
  })()
  return running
}

onLocalChange(() => {
  if (state.status !== 'in') return
  setSync('saving')
  clearTimeout(soon)
  soon = setTimeout(() => void push(), 800)
})

async function signedIn(user: AccountUser): Promise<void> {
  set({ status: 'in', user, google, sync: 'saving' })
  try {
    const stored = await accountApi.progress()
    revision = stored.revision
    const theirs = cleanProgress(stored.data)
    const merged = mergeProgress(theirs, currentProgress())
    saveProgress(merged, true)
    if (stored.revision === 0 || !sameProgress(merged, theirs)) await push()
    else setSync('saved')
  } catch {
    setSync('offline')
  }
}

// ---- actions ----------------------------------------------------------------------------------------

export async function register(input: { email: string; password: string; name?: string }): Promise<string> {
  const { user, recoveryCode } = await accountApi.register(input)
  await signedIn(user)
  return recoveryCode
}

export async function login(input: { email: string; password: string }): Promise<void> {
  const { user } = await accountApi.login(input)
  await signedIn(user)
}

export async function recover(input: { email: string; recoveryCode: string; newPassword: string }): Promise<string> {
  const { user, recoveryCode } = await accountApi.recover(input)
  await signedIn(user)
  return recoveryCode
}

/** Where "Sign in with Google" goes; Google brings the browser back to `back`. */
export const googleUrl = (back: string) => `/api/auth/google?return=${encodeURIComponent(back)}`

/**
 * Signs out. What is not sent yet is sent first - and if it cannot be (offline), nothing happens and the caller
 * says so: the progress must not be lost. Then this browser forgets the progress (it lives in the account now).
 */
export async function logout(everywhere = false): Promise<void> {
  if (state.status === 'in') {
    await push()
    // The session had already ended (401 while sending): signed out, and the unsent progress stays here.
    if (state.status !== 'in') return
    if (state.sync !== 'saved') throw new ApiError('not_saved', 'The progress is not saved in the account yet')
  }
  await accountApi.logout(everywhere)
  forget()
}

export async function deleteAccount(password?: string): Promise<void> {
  await accountApi.remove(password)
  forget()
}

function forget() {
  clearTimeout(soon)
  revision = 0
  again = false
  // Signed out first: clearing this browser must not be sent to the account as an empty progress.
  set({ status: 'out', google })
  resetProgress()
}

/** After a password change and the like: the user as the server now sees them. */
export async function refreshUser(): Promise<void> {
  const me = await accountApi.me()
  if (me.user && state.status === 'in') set({ ...state, user: me.user })
}

/** For tests: back to the start. */
export function resetAccountForTests() {
  clearTimeout(soon)
  revision = 0
  running = null
  again = false
  notice = null
  set({ status: 'loading' })
}
