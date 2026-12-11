import type { Issue, Project } from './types.js'

export interface SuggestedValue {
  value: string
  warnings: number
  // Locales that keep the value as it is
  same: Set<string>
  // Locale -> another text for the same key
  translations: Map<string, string>
}

export interface IgnoreValuesSuggestion {
  warnings: number
  values: number
  // Short values that no locale translates
  brands: SuggestedValue[]
  // Short values that at least one locale translates
  needsTranslation: SuggestedValue[]
  // Never worth ignoring, so only their number is kept
  sentences: number
}

const MAX_WORDS = 3
const SENTENCE_END = /[.!?؟。]$/

export function suggestIgnoreValues(
  project: Project,
  issues: Issue[]
): IgnoreValuesSuggestion {
  const base = project.locales.get(project.baseLocale)
  const found = new Map<string, SuggestedValue>()
  let warnings = 0

  for (const issue of issues) {
    if (issue.check !== 'untranslated' || !issue.key) continue
    const value = project.locales
      .get(issue.locale)
      ?.entries.get(issue.key)
      ?.value.trim()
    if (!value) continue

    const id = value.toLowerCase()
    let suggested = found.get(id)
    if (!suggested) {
      suggested = {
        value,
        warnings: 0,
        same: new Set(),
        translations: new Map()
      }
      found.set(id, suggested)
    }
    warnings++
    suggested.warnings++
    suggested.same.add(issue.locale)

    const baseValue = base?.entries.get(issue.key)?.value.trim()
    for (const locale of project.locales.values()) {
      if (locale === base || suggested.translations.has(locale.code)) continue
      const text = locale.entries.get(issue.key)?.value.trim()
      if (text && text.toLowerCase() !== id && text !== baseValue) {
        suggested.translations.set(locale.code, text)
      }
    }
  }

  const all = [...found.values()]
  const short = all.filter(({ value }) => !isSentence(value))
  return {
    warnings,
    values: all.length,
    brands: mostWarnings(short.filter((v) => v.translations.size === 0)),
    needsTranslation: mostWarnings(
      short.filter((v) => v.translations.size > 0)
    ),
    sentences: all.length - short.length
  }
}

function isSentence(value: string): boolean {
  return value.split(/\s+/).length > MAX_WORDS || SENTENCE_END.test(value)
}

function mostWarnings(values: SuggestedValue[]): SuggestedValue[] {
  return values.sort(
    (a, b) =>
      b.warnings - a.warnings ||
      compare(a.value.toLowerCase(), b.value.toLowerCase())
  )
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
