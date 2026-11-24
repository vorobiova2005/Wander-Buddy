import { createInstance } from 'i18next'
import uk from './locales/uk.json'

/**
 * The same texts for the server (titles and descriptions of the pages): its own i18next instance, without React,
 * ready at once - no other request shares it, so nothing to switch per request yet (English comes later).
 */
const i18n = createInstance()
void i18n.init({
  resources: { uk: { translation: uk } },
  lng: 'uk',
  fallbackLng: 'uk',
  interpolation: { escapeValue: false },
  initAsync: false,
})

export const serverT = i18n.t.bind(i18n)
