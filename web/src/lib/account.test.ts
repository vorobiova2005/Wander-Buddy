import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAccountServer } from '../test/fakeAccounts'
import { loadAccount, login, logout, register, resetAccountForTests, useAccount } from './account'
import { cleanProgress, currentProgress, mergeProgress, setSettlingProfile, toggleSettlingStep, resetProgress, resetProgressCache, saveProgress, toggleStep, totalXp, type Progress, type QuestInfo } from './progress'

const info = (key: string, cityName = key): QuestInfo => ({
  key,
  cityId: key,
  cityName,
  center: { lat: 50.5, lon: 9.7 },
  date: '2026-11-28',
  steps: 3,
  rainy: false,
  early: false,
})
const tick = (p: Progress, key: string, index: number, at: string) => toggleStep(p, info(key), index, { xp: 10 }, new Date(at))

let server: ReturnType<typeof fakeAccountServer>

/** This test's browser: its own session at the shared fake server. `online: false` - the network is down. */
function useBrowser() {
  const handle = server.browser()
  const net = { online: true }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (!net.online) throw new TypeError('Failed to fetch')
      return (await handle(String(input), init?.method, init?.body as string | undefined)) ?? new Response('{}', { status: 404 })
    }),
  )
  return net
}

/** A whole other device: its own session, its own progress. */
async function otherDevice(email: string, change: (p: Progress) => Progress) {
  const handle = server.browser()
  await handle('/api/auth/login', 'POST', JSON.stringify({ email, password: 'long enough' }))
  const stored = (await (await handle('/api/progress'))!.json()) as { data: Progress; revision: number }
  await handle('/api/progress', 'PUT', JSON.stringify({ data: change(stored.data), revision: stored.revision }))
}

const state = () => renderHook(() => useAccount()).result.current

beforeEach(() => {
  localStorage.clear()
  resetProgressCache()
  resetAccountForTests()
  server = fakeAccountServer()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the account in the browser', () => {
  it('is off when the server has no accounts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { code: 'not_found' } }), { status: 404 })))
    await loadAccount()
    expect(state().status).toBe('off')
  })

  it("moves a guest's progress into a new account", async () => {
    useBrowser()
    await loadAccount()
    expect(state().status).toBe('out')
    saveProgress(tick(currentProgress(), 'fulda', 0, '2026-11-28T09:00:00Z'))
    await act(() => register({ email: 'v@x.de', password: 'long enough' }))
    expect(state()).toMatchObject({ status: 'in', sync: 'saved' })
    expect(server.progressOf('v@x.de')).toMatchObject({ revision: 1, data: { quests: { fulda: { cityId: 'fulda' } } } })
  })

  it('sends a tick a moment later', async () => {
    useBrowser()
    await loadAccount()
    await act(() => register({ email: 'v@x.de', password: 'long enough' }))
    vi.useFakeTimers()
    act(() => saveProgress(tick(currentProgress(), 'kassel', 0, '2026-11-28T10:00:00Z')))
    expect(state()).toMatchObject({ sync: 'saving' })
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(state()).toMatchObject({ sync: 'saved' })
    expect(server.progressOf('v@x.de')?.data).toMatchObject({ quests: { kassel: {} } })
  })

  it('merges what another device saved meanwhile, instead of overwriting it', async () => {
    useBrowser()
    await loadAccount()
    await act(() => register({ email: 'v@x.de', password: 'long enough' }))
    await otherDevice('v@x.de', (p) => tick(p, 'eisenach', 0, '2026-11-28T11:00:00Z'))
    vi.useFakeTimers()
    act(() => saveProgress(tick(currentProgress(), 'kassel', 0, '2026-11-28T12:00:00Z')))
    await act(() => vi.advanceTimersByTimeAsync(1000))
    const stored = server.progressOf('v@x.de')!.data as Progress
    expect(Object.keys(stored.quests).sort()).toEqual(['eisenach', 'kassel'])
    expect(Object.keys(currentProgress().quests).sort()).toEqual(['eisenach', 'kassel'])
  })

  it('signs out: this browser forgets the progress; signing in elsewhere brings it back (the D05 criterion)', async () => {
    useBrowser()
    await loadAccount()
    await act(() => register({ email: 'v@x.de', password: 'long enough' }))
    vi.useFakeTimers()
    act(() => saveProgress(tick(tick(currentProgress(), 'fulda', 0, '2026-11-28T09:00:00Z'), 'fulda', 1, '2026-11-28T09:30:00Z')))
    await act(() => logout())
    expect(state().status).toBe('out')
    expect(totalXp(currentProgress())).toBe(0)

    // Another browser: empty storage, its own session.
    vi.useRealTimers()
    localStorage.clear()
    resetProgressCache()
    resetAccountForTests()
    useBrowser()
    await loadAccount()
    await act(() => login({ email: 'v@x.de', password: 'long enough' }))
    expect(totalXp(currentProgress())).toBe(20)
  })

  it('a tick made while a save is on its way is saved before signing out', async () => {
    const handle = server.browser()
    let release: () => void = () => undefined
    let holdNext = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (holdNext && init?.method === 'PUT') {
          holdNext = false
          await new Promise<void>((r) => (release = r))
        }
        return (await handle(String(input), init?.method, init?.body as string | undefined)) ?? new Response('{}', { status: 404 })
      }),
    )
    await loadAccount()
    await act(() => register({ email: 'v@x.de', password: 'long enough' }))
    vi.useFakeTimers()
    holdNext = true
    act(() => saveProgress(tick(currentProgress(), 'fulda', 0, '2026-11-28T09:00:00Z')))
    await act(() => vi.advanceTimersByTimeAsync(1000)) // the first save is now stuck on its way
    act(() => saveProgress(tick(currentProgress(), 'kassel', 0, '2026-11-28T09:05:00Z')))
    const out = logout()
    release()
    await act(() => out)
    expect(Object.keys((server.progressOf('v@x.de')!.data as Progress).quests).sort()).toEqual(['fulda', 'kassel'])
    expect(state().status).toBe('out')
  })

  it('keeps the progress here when the session had already ended elsewhere', async () => {
    useBrowser()
    await loadAccount()
    await act(() => register({ email: 'v@x.de', password: 'long enough' }))
    // "Sign out everywhere" on another device: this session is gone on the server.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { code: 'unauthorized' } }), { status: 401 })))
    act(() => saveProgress(tick(currentProgress(), 'fulda', 0, '2026-11-28T09:00:00Z')))
    await act(() => logout())
    expect(state().status).toBe('out')
    expect(totalXp(currentProgress())).toBe(10)
    resetProgress()
  })

  it('"start over" while signed in empties the account too', async () => {
    useBrowser()
    await loadAccount()
    saveProgress(tick(currentProgress(), 'fulda', 0, '2026-11-28T09:00:00Z'))
    await act(() => register({ email: 'v@x.de', password: 'long enough' }))
    vi.useFakeTimers()
    act(() => resetProgress())
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(server.progressOf('v@x.de')?.data).toMatchObject({ quests: {} })
  })

  it('does not sign out while the progress cannot be saved', async () => {
    const net = useBrowser()
    await loadAccount()
    await act(() => register({ email: 'v@x.de', password: 'long enough' }))
    act(() => saveProgress(tick(currentProgress(), 'fulda', 0, '2026-11-28T09:00:00Z')))
    net.online = false
    await act(() => expect(logout()).rejects.toMatchObject({ code: 'not_saved' }))
    expect(state()).toMatchObject({ status: 'in', sync: 'offline' })
    expect(totalXp(currentProgress())).toBe(10)
    resetProgress()
  })
})

describe('mergeProgress', () => {
  const empty: Progress = { v: 1, since: null, quests: {} }

  it('keeps the quests of both sides', () => {
    const a = tick(empty, 'fulda', 0, '2026-11-20T09:00:00Z')
    const b = tick(empty, 'kassel', 0, '2026-11-28T09:00:00Z')
    const m = mergeProgress(a, b)
    expect(Object.keys(m.quests).sort()).toEqual(['fulda', 'kassel'])
    expect(m.since).toBe('2026-11-20')
  })

  it('lets the later change of a quest win - an undo too', () => {
    const both = tick(tick(empty, 'fulda', 0, '2026-11-28T09:00:00Z'), 'fulda', 1, '2026-11-28T09:10:00Z')
    const undone = tick(both, 'fulda', 1, '2026-11-28T09:20:00Z') // the phone took step 2 back
    expect(totalXp(mergeProgress(both, undone))).toBe(10)
    expect(totalXp(mergeProgress(undone, both))).toBe(10)
  })

  it('reads records from before updatedAt by their latest tick', () => {
    const old = tick(empty, 'fulda', 0, '2026-11-20T09:00:00Z')
    delete old.quests.fulda.updatedAt
    const newer = tick(tick(empty, 'fulda', 0, '2026-11-20T09:00:00Z'), 'fulda', 1, '2026-11-21T09:00:00Z')
    expect(totalXp(mergeProgress(old, newer))).toBe(20)
    expect(totalXp(mergeProgress(newer, old))).toBe(20)
  })

  it('merges the first-30-days ticks step by step - the later change wins, an untick too', () => {
    const profile = { arrival: '2026-09-20', semesterStart: '2026-10-05', citizenship: 'eu' as const, erasmus: true }
    const phone = toggleSettlingStep(setSettlingProfile(empty, profile, new Date('2026-09-20T08:00:00Z')), 'registration', new Date('2026-09-21T09:00:00Z'))
    const laptop = toggleSettlingStep(toggleSettlingStep(phone, 'sim-card', new Date('2026-09-21T10:00:00Z')), 'registration', new Date('2026-09-21T11:00:00Z'))
    const m = mergeProgress(phone, laptop)
    expect(m.settling?.steps.registration.done).toBe(false)
    expect(m.settling?.steps['sim-card'].done).toBe(true)
    expect(m.settling?.profile?.arrival).toBe('2026-09-20')
    const moved = setSettlingProfile(phone, { ...profile, arrival: '2026-09-25' }, new Date('2026-09-22T00:00:00Z'))
    expect(mergeProgress(moved, laptop).settling?.profile?.arrival).toBe('2026-09-25')
    expect(mergeProgress(empty, laptop).settling).toEqual(laptop.settling)
  })

  it('drops a broken settling profile or step, keeps the rest', () => {
    const clean = cleanProgress({
      v: 1,
      since: null,
      quests: {},
      settling: {
        profile: { arrival: 'soon', semesterStart: '2026-10-05', citizenship: 'eu', erasmus: true, updatedAt: 'x' },
        steps: { registration: { done: true, at: '2026-09-21T09:00:00Z' }, broken: { done: 'yes' } },
      },
    })
    expect(clean.settling).toEqual({ steps: { registration: { done: true, at: '2026-09-21T09:00:00Z' } } })
  })

  it('keeps the higher celebrated level', () => {
    expect(mergeProgress({ ...empty, best: 3 }, { ...empty, best: 2 }).best).toBe(3)
  })
})
