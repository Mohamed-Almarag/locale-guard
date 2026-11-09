import { FORMATS } from './config.js'
import { type PatternMatch, matchPattern } from './loaders/pattern.js'
import { isLocaleCode, pluralLocale } from './locale-code.js'

export type Library = keyof typeof FORMATS

// Names in FORMATS that are not packages a project installs
const NOT_PACKAGES = new Set<string>(['json', 'icu', 'formatjs'])

export const LIBRARIES = (Object.keys(FORMATS) as Library[]).filter(
  (name) => !NOT_PACKAGES.has(name)
)

// In FORMATS order, so vue-i18n comes before @nuxtjs/i18n
export function findLibraries(packageJson: unknown): Library[] {
  const installed = new Set(
    ['dependencies', 'devDependencies'].flatMap((field) =>
      Object.keys(objectAt(packageJson, field))
    )
  )
  return LIBRARIES.filter((name) => installed.has(name))
}

export interface FoundPattern {
  pattern: string
  locales: string[]
  files: number
}

const EXTENSION = /\.(json|ya?ml)$/i
// Two locales at least, so a lone folder such as `src` is not taken for one
const MIN_LOCALES = 2

// Patterns with {locale} that the paths fit, the most locales first
export function findPatterns(paths: string[]): FoundPattern[] {
  const patterns = new Set(paths.flatMap(candidates))
  // `{locale}/**/*.json` already holds what `{locale}/*.json` holds
  for (const pattern of [...patterns]) {
    const deeper = pattern.replace(/(^|\/)\{locale\}\/\*\./, '$1{locale}/**/*.')
    if (deeper !== pattern && patterns.has(deeper)) patterns.delete(pattern)
  }

  const found: FoundPattern[] = []
  for (const pattern of patterns) {
    const matched = matching(pattern, paths)
    const locales = [...new Set(matched.map((m) => m.locale))].sort()
    if (locales.length >= MIN_LOCALES) {
      found.push({ pattern, locales, files: matched.length })
    }
  }
  return found.sort(
    (a, b) =>
      b.locales.length - a.locales.length ||
      b.files - a.files ||
      (a.pattern < b.pattern ? -1 : 1)
  )
}

// The locales a pattern finds, as the checks read them
export function localesOf(patterns: string[], paths: string[]): string[] {
  const locales = patterns.flatMap((pattern) =>
    matching(pattern, paths).map((m) => m.locale)
  )
  return [...new Set(locales)].sort()
}

function matching(pattern: string, paths: string[]): PatternMatch[] {
  return paths
    .map((path) => matchPattern(pattern, path))
    .filter((m): m is PatternMatch => !!m && isLocaleCode(m.locale))
}

// `locales/ar.json`, `config/locales/devise.ar.yml`, `locales/ar/common.json`
function candidates(path: string): string[] {
  const extension = EXTENSION.exec(path)?.[0]
  if (!extension) return []
  const dirs = path.split('/')
  const name = (dirs.pop() as string).slice(0, -extension.length)
  const found: string[] = []

  const pieces = name.split('.')
  pieces.forEach((piece, i) => {
    if (!isLanguage(piece)) return
    const file = [...pieces.slice(0, i), '{locale}', ...pieces.slice(i + 1)]
    found.push([...dirs, `${file.join('.')}${extension}`].join('/'))
  })
  dirs.forEach((dir, i) => {
    if (!isLanguage(dir)) return
    const nested = i < dirs.length - 1
    const files = nested ? `**/*${extension}` : `*${extension}`
    found.push([...dirs.slice(0, i), '{locale}', files].join('/'))
  })
  return found
}

function isLanguage(code: string): boolean {
  return isLocaleCode(code) && pluralLocale(code) !== undefined
}

function objectAt(value: unknown, field: string): Record<string, unknown> {
  const inner =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)[field]
      : undefined
  return inner && typeof inner === 'object' && !Array.isArray(inner)
    ? (inner as Record<string, unknown>)
    : {}
}
