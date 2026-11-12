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

// Places that differ in one folder name as one: `plugins/*-assets/lang/{locale}.json`
export function combinePatterns(
  found: FoundPattern[],
  paths: string[]
): FoundPattern[] {
  const groups = new Map<string, string[][]>()
  for (const { pattern } of found) {
    const parts = pattern.split('/')
    parts.slice(0, -1).forEach((part, i) => {
      if (part.includes('{locale}') || part.includes('*')) return
      const key = [...parts.slice(0, i), '\0', ...parts.slice(i + 1)].join('/')
      groups.set(key, [...(groups.get(key) ?? []), parts])
    })
  }

  const combined = new Map<string, FoundPattern>()
  for (const [key, members] of groups) {
    if (members.length < 2) continue
    const index = key.split('/').indexOf('\0')
    const names = members.map((parts) => parts[index] as string)
    // Whole words only: `*-assets`, never `*es` for `messages` and `locales`
    const shared = commonStart(names)
    const start = shared.slice(0, lastSeparator(shared) + 1)
    const ending = reverse(
      commonStart(names.map((n) => reverse(n.slice(start.length))))
    )
    const cut = ending.search(/[-_.]/)
    const end = cut === -1 ? '' : ending.slice(cut)
    if (!start && !end) continue
    const part = `${start}*${end}`
    const pattern = key.replace('\0', part)
    const matched = matching(pattern, paths)
    const locales = [...new Set(matched.map((m) => m.locale))].sort()
    combined.set(pattern, { pattern, locales, files: matched.length })
  }
  return [...combined.values()].sort(
    (a, b) =>
      b.locales.length - a.locales.length ||
      b.files - a.files ||
      (a.pattern < b.pattern ? -1 : 1)
  )
}

function commonStart(names: string[]): string {
  const [first = ''] = names
  let length = 0
  while (
    length < first.length &&
    names.every((name) => name[length] === first[length])
  ) {
    length++
  }
  return first.slice(0, length)
}

function lastSeparator(text: string): number {
  return Math.max(
    text.lastIndexOf('-'),
    text.lastIndexOf('_'),
    text.lastIndexOf('.')
  )
}

function reverse(text: string): string {
  return [...text].reverse().join('')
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

// `locales/ar.json`, `locales/devise.ar.yml`, `lang/main-ar.json`, `locales/ar/x.json`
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
  // `main-pt-BR.json`: the whole code after the first hyphen that leads to one
  const hyphen = [...name.matchAll(/-/g)].find((m) => {
    const before = name.slice(0, m.index)
    return !isLocaleCode(before) && isLanguage(name.slice(m.index + 1))
  })
  if (hyphen && !name.includes('.')) {
    const file = `${name.slice(0, hyphen.index + 1)}{locale}`
    found.push([...dirs, `${file}${extension}`].join('/'))
  }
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
