import type {
  IgnoreValuesSuggestion,
  SuggestedValue
} from '../core/suggest-ignore-values.js'

const MAX_LISTED_LOCALES = 6
const MAX_EXAMPLE_LENGTH = 40

// YAML to paste in the settings file. A line starting with `#-` joins the list
// when only its `#` is deleted, so it has no space after the `#`
export function renderIgnoreValues(suggestion: IgnoreValuesSuggestion): string {
  const { warnings, values, brands, needsTranslation, sentences } = suggestion
  const lines = [
    `# ${count(warnings, 'untranslated warning')} in ${count(values, 'value')}.`,
    '',
    'ignore-values:',
    '  # Possible brand names: not translated in any locale.',
    '  # Delete what should be translated.',
    ...brands.map((v) => `  - ${quote(v.value)}  # same in ${where(v)}`)
  ]
  if (needsTranslation.length > 0) {
    lines.push(
      '',
      '  # Needs translation: you translated these in some locales, but not in all.',
      '  # To keep one as it is, delete the # before its dash.',
      ...needsTranslation.map(
        (v) => `  #- ${quote(v.value)}  # same in ${where(v)}; ${example(v)}`
      )
    )
  }
  if (sentences > 0) {
    const [verb, target] =
      sentences === 1 ? ['needs', 'it'] : ['need', 'each one']
    lines.push(
      '',
      `  # ${count(sentences, 'sentence')} ${verb} translation. Run npx locale-guard-cli --all to see ${target} with its file and line.`
    )
  }
  return lines.join('\n')
}

function where({ same }: SuggestedValue): string {
  return same.size > MAX_LISTED_LOCALES
    ? `${same.size} locales`
    : [...same].sort().join(', ')
}

// The first locale's text, and how many more there are
function example({ translations }: SuggestedValue): string {
  const [first = ''] = [...translations.keys()].sort()
  const text = [...(translations.get(first) ?? '').replace(/\s+/g, ' ')]
    .slice(0, MAX_EXAMPLE_LENGTH)
    .join('')
  const more = translations.size - 1
  return `${first}: ${quote(text)}${more > 0 ? ` and ${more} more` : ''}`
}

function quote(text: string): string {
  return JSON.stringify(text)
}

function count(number: number, noun: string): string {
  return `${number} ${noun}${number === 1 ? '' : 's'}`
}
