// The language of the ecloud window. Asked once, then remembered on this PC.
import type { Ask } from './ask.ts'
import type { Catalog } from './catalog.ts'
import { speak } from './words.ts'

const CHOICES: Record<string, string> = { 1: 'en', 2: 'vi' }

export async function chooseLanguage(catalog: Pick<Catalog, 'get' | 'set'>, ask: Ask, wanted?: string): Promise<void> {
  let language = wanted ?? catalog.get('language')
  while (!language) {
    language = CHOICES[await ask('Choose a language / Chọn ngôn ngữ (1 = English, 2 = Tiếng Việt)')] ?? null
    if (language) catalog.set('language', language)
  }
  speak(language)
}
