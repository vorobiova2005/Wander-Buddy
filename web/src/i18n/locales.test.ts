import { describe, expect, it } from 'vitest'
import en from './locales/en.json'
import uk from './locales/uk.json'

/**
 * D07: no untranslated string. Both languages have the same texts (plural forms aside - Ukrainian has few/many,
 * English only one/other), with the same {{placeholders}}, and the English ones have no Ukrainian left in them.
 */

type Tree = { [key: string]: string | string[] | Tree }

function flatten(tree: Tree, prefix = ''): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') out.set(path, [value])
    else if (Array.isArray(value)) out.set(path, value)
    else for (const [k, v] of flatten(value, path)) out.set(k, v)
  }
  return out
}

/** "unit.towns_few" → "unit.towns": a text with its plural forms is one text. */
const base = (key: string) => key.replace(/_(zero|one|two|few|many|other)$/, '')

function texts(tree: Tree) {
  const byBase = new Map<string, string[]>()
  for (const [key, values] of flatten(tree)) byBase.set(base(key), [...(byBase.get(base(key)) ?? []), ...values])
  return byBase
}

const placeholders = (values: string[]) => [...new Set(values.flatMap((v) => v.match(/\{\{\s*\w+\s*\}\}/g) ?? []))].sort()

const ukTexts = texts(uk as Tree)
const enTexts = texts(en as Tree)

describe('the translations', () => {
  it('have the same texts in both languages', () => {
    expect([...enTexts.keys()].sort()).toEqual([...ukTexts.keys()].sort())
  })

  it('keep the same placeholders', () => {
    for (const [key, values] of ukTexts) expect(placeholders(enTexts.get(key) ?? []), key).toEqual(placeholders(values))
  })

  it('give lists (Wander lines) the same length', () => {
    for (const [key, values] of flatten(uk as Tree)) {
      if (Array.isArray((key.split('.').reduce<unknown>((t, k) => (t as Tree)[k], uk)))) {
        expect(flatten(en as Tree).get(key)?.length, key).toBe(values.length)
      }
    }
  })

  it('leave no Ukrainian in the English texts', () => {
    // The language switch names each language in its own words.
    const allowed = new Set(['app.languageName.uk'])
    for (const [key, values] of flatten(en as Tree)) {
      if (!allowed.has(key)) for (const v of values) expect(v, key).not.toMatch(/[А-Яа-яЄєІіЇїҐґ]/)
    }
  })

  it('use plural forms each language needs', () => {
    const forms = (tree: Tree, form: string) => [...flatten(tree).keys()].filter((k) => k.endsWith(`_${form}`)).map(base)
    // Ukrainian: one, few, many, other for every counted text; English: one and other.
    for (const key of forms(uk as Tree, 'one')) {
      for (const form of ['few', 'many', 'other']) expect(forms(uk as Tree, form), `${key}_${form}`).toContain(key)
      for (const form of ['one', 'other']) expect(forms(en as Tree, form), `en ${key}_${form}`).toContain(key)
    }
  })
})
