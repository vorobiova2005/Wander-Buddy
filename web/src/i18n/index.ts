import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { setAppLocale } from '../lib/time'
import en from './locales/en.json'
import uk from './locales/uk.json'

/**
 * The app's languages: Ukrainian first (the students it is made for), English as the switch in the footer.
 * The choice is kept in this browser; dates and numbers follow it (lib/time.ts `appLocale`).
 */
export const LANGUAGES = ['uk', 'en'] as const
export type Language = (typeof LANGUAGES)[number]

const KEY = 'wb.lang'
const LOCALES: Record<Language, string> = { uk: 'uk-UA', en: 'en-GB' }

function saved(): Language {
  try {
    const value = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)
    return value === 'en' ? 'en' : 'uk'
  } catch {
    return 'uk' // storage blocked: Ukrainian, as for anyone new
  }
}

const first = saved()
setAppLocale(LOCALES[first])
void i18n.use(initReactI18next).init({
  resources: { uk: { translation: uk }, en: { translation: en } },
  lng: first,
  fallbackLng: 'uk',
  interpolation: { escapeValue: false },
})
if (typeof document !== 'undefined') document.documentElement.lang = first

export function setLanguage(lang: Language) {
  try {
    localStorage.setItem(KEY, lang)
  } catch {
    // kept for this visit only
  }
  setAppLocale(LOCALES[lang])
  document.documentElement.lang = lang
  void i18n.changeLanguage(lang)
}

export default i18n
