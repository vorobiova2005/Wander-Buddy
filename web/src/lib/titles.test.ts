import { describe, expect, it } from 'vitest'
import { serverT } from '../i18n/server'
import { screenDescription, screenTitle, townFromId } from './titles'

const search = { from: 'Fulda', date: '2026-11-28', time: '09:00', maxMinutes: 90 }

describe('townFromId', () => {
  it.each([
    ['hunfeld', 'Hunfeld'],
    ['bad-hersfeld', 'Bad Hersfeld'],
    ['frankfurt-am-main', 'Frankfurt am Main'],
    ['steinau-an-der-strasse', 'Steinau an der Strasse'],
    ['neuhof-2', 'Neuhof'],
  ])('%s → %s', (id, name) => expect(townFromId(id)).toBe(name))
})

describe('titles and descriptions (the server side of the pages)', () => {
  it('names every screen as the app does', () => {
    expect(screenTitle({ name: 'search' }, serverT)).toBe('Куди поїхати · Wander Buddy')
    expect(screenTitle({ name: 'results', search }, serverT)).toBe('Поїздки · Wander Buddy')
    expect(screenTitle({ name: 'quest', search, cityId: 'bad-hersfeld' }, serverT)).toBe('Квест: Bad Hersfeld · Wander Buddy')
    expect(screenTitle({ name: 'quest', search, cityId: 'hunfeld' }, serverT, 'Hünfeld')).toBe('Квест: Hünfeld · Wander Buddy')
    expect(screenTitle({ name: 'progress' }, serverT)).toBe('Мій прогрес · Wander Buddy')
  })

  it('puts no made-up text from a URL into a title', () => {
    for (const cityId of ['Free Money Here', '-5', 'x"<b>', 'a--b']) {
      expect(screenTitle({ name: 'quest', search, cityId }, serverT)).toBe('Квест · Wander Buddy')
      expect(screenDescription({ name: 'quest', search, cityId }, serverT)).toMatch(/^Куди поїхати на день/)
    }
    // a town id no search ever found (the server says so - null): no name either
    expect(screenTitle({ name: 'quest', search, cityId: 'free-money-here' }, serverT, null)).toBe('Квест · Wander Buddy')
    expect(screenDescription({ name: 'quest', search, cityId: 'free-money-here' }, serverT, null)).toMatch(/^Куди поїхати на день/)
  })

  it('describes a search and a quest by their URL', () => {
    expect(screenDescription({ name: 'results', search }, serverT)).toBe(
      'Куди поїхати з Fulda · сб 28.11 · 09:00 · до 1 год 30 хв: міста, погода і топ-3 від Вандера.',
    )
    expect(screenDescription({ name: 'results', search: { ...search, from: '', lat: 50.5, lon: 9.7 } }, serverT)).toMatch(/^Куди поїхати з Моє місце/)
    expect(screenDescription({ name: 'quest', search, cityId: 'schluchtern' }, serverT)).toBe(
      'План дня в Schluchtern - квест від Вандера: сб 28.11, виїзд о 09:00.',
    )
  })
})
