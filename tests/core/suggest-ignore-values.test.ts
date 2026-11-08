import { describe, expect, it } from 'vitest'
import { analyze } from '../../src/core/analyze.js'
import {
  CONFIG_FILE,
  parseConfig,
  readConfigFile
} from '../../src/core/config.js'
import { suggestIgnoreValues } from '../../src/core/suggest-ignore-values.js'
import { renderIgnoreValues } from '../../src/reporters/ignore-values.js'
import { json, load } from '../helpers.js'

async function suggestion(
  locales: Record<string, Record<string, string>>,
  ignoreValues: string[] = []
) {
  const project = await load(
    Object.fromEntries(
      Object.entries(locales).map(([code, values]) => [
        `locales/${code}.json`,
        json(values)
      ])
    )
  )
  return suggestIgnoreValues(
    project,
    analyze(project, { format: 'json', ignoreValues })
  )
}

const names = (values: { value: string }[]) => values.map((v) => v.value)

describe('suggestIgnoreValues', () => {
  it('lists a short value no locale translates as a possible brand', async () => {
    const found = await suggestion({
      en: { pay: 'Google Pay' },
      fr: { pay: 'Google Pay' },
      de: { pay: 'Google Pay' }
    })
    expect(found.warnings).toBe(2)
    expect(found.values).toBe(1)
    expect(names(found.brands)).toEqual(['Google Pay'])
    expect(found.needsTranslation).toEqual([])
    expect(found.sentences).toBe(0)
  })

  it('moves a short value to needs translation when a locale translates it', async () => {
    const found = await suggestion({
      en: { save: 'Save changes' },
      fr: { save: 'Save changes' },
      de: { save: 'Änderungen speichern' }
    })
    expect(found.brands).toEqual([])
    expect(names(found.needsTranslation)).toEqual(['Save changes'])
    expect(found.needsTranslation[0]?.translations.get('de')).toBe(
      'Änderungen speichern'
    )
  })

  it('counts sentences without listing them, translated or not', async () => {
    const found = await suggestion({
      en: {
        a: 'This has more than three words',
        b: 'Are you sure?',
        c: 'Go on'
      },
      fr: {
        a: 'This has more than three words',
        b: 'Are you sure?',
        c: 'Go on'
      },
      de: { a: 'Das ist ein längerer Satz', b: 'Are you sure?', c: 'Go on' }
    })
    expect(found.sentences).toBe(2)
    expect(names(found.brands)).toEqual(['Go on'])
    expect(found.needsTranslation).toEqual([])
    expect(found.values).toBe(3)
  })

  it('treats the same value in another case as one value', async () => {
    const found = await suggestion({
      en: { a: 'Open Source', b: 'open source' },
      fr: { a: 'Open Source', b: 'open source' }
    })
    expect(found.values).toBe(1)
    expect(found.brands[0]?.warnings).toBe(2)
  })

  it('orders by warnings, then by name', async () => {
    const found = await suggestion({
      en: { a: 'Zeta Pay', b: 'Alpha Pay', c: 'Most Used', d: 'Most Used' },
      fr: { a: 'Zeta Pay', b: 'Alpha Pay', c: 'Most Used', d: 'Most Used' }
    })
    expect(names(found.brands)).toEqual(['Most Used', 'Alpha Pay', 'Zeta Pay'])
  })

  it('leaves out what ignore-values already holds', async () => {
    const found = await suggestion(
      { en: { pay: 'Google Pay' }, fr: { pay: 'Google Pay' } },
      ['google pay']
    )
    expect(found.values).toBe(0)
  })

  it('leaves out other issues and the copied-file warning', async () => {
    const found = await suggestion({
      en: { a: 'One', b: 'Two', c: 'Three', d: 'Four words in here' },
      es: { a: 'Hola mundo uno', b: 'Hola mundo dos' },
      de: { a: 'Hola mundo uno', b: 'Hola mundo dos' }
    })
    expect(found.warnings).toBe(0)
    expect(found.values).toBe(0)
  })
})

describe('renderIgnoreValues', () => {
  it('writes the agreed shape', async () => {
    const found = await suggestion({
      en: {
        pay: 'Google Pay',
        save: 'Save changes',
        long: 'This has more than three words'
      },
      fr: {
        pay: 'Google Pay',
        save: 'Save changes',
        long: 'This has more than three words'
      },
      de: {
        pay: 'Google Pay',
        save: 'Änderungen speichern',
        long: 'This has more than three words'
      },
      es: {
        pay: 'Google Pay',
        save: 'Guardar cambios',
        long: 'This has more than three words'
      }
    })
    expect(renderIgnoreValues(found)).toBe(
      [
        '# 7 untranslated warnings in 3 values.',
        '',
        'ignore-values:',
        '  # Possible brand names: not translated in any locale.',
        '  # Delete what should be translated.',
        '  - "Google Pay"  # same in de, es, fr',
        '',
        '  # Needs translation: you translated these in some locales, but not in all.',
        '  # To keep one as it is, delete the # before its dash.',
        '  #- "Save changes"  # same in fr; de: "Änderungen speichern" and 1 more',
        '',
        '  # 1 sentence needs translation. Run npx locale-guard-cli --all to see it with its file and line.'
      ].join('\n')
    )
  })

  it('counts the locales when there are many, and cuts a long example', () => {
    const list = renderIgnoreValues({
      warnings: 2,
      values: 2,
      brands: [
        {
          value: 'Stripe',
          warnings: 1,
          same: new Set(['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7']),
          translations: new Map()
        }
      ],
      needsTranslation: [
        {
          value: 'Say "hi"',
          warnings: 1,
          same: new Set(['fr']),
          translations: new Map([['de', 'x'.repeat(50)]])
        }
      ],
      sentences: 0
    })
    expect(list).toContain('  - "Stripe"  # same in 7 locales')
    expect(list).toContain(
      `  #- "Say \\"hi\\""  # same in fr; de: "${'x'.repeat(40)}"`
    )
    expect(list).not.toContain('sentence')
  })

  const brand = {
    value: 'Stripe',
    warnings: 1,
    same: new Set(['fr']),
    translations: new Map<string, string>()
  }
  const word = {
    value: 'Say "hi"',
    warnings: 1,
    same: new Set(['fr']),
    translations: new Map([['de', 'Hallo']])
  }
  const ignored = (text: string) => {
    const file = readConfigFile(
      CONFIG_FILE,
      `files: locales/{locale}.json\n${text}\n`
    )
    if (typeof file === 'string') throw new Error(file)
    const parsed = parseConfig({}, file)
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    return parsed.config['ignore-values']
  }

  it('is valid settings, where deleting # adds the value', () => {
    const list = renderIgnoreValues({
      warnings: 2,
      values: 2,
      brands: [brand],
      needsTranslation: [word],
      sentences: 3
    })
    expect(ignored(list)).toEqual(['Stripe'])
    expect(ignored(list.replace('#- ', '- '))).toEqual(['Stripe', 'Say "hi"'])
  })

  it('is valid settings with nothing but comments in the list', () => {
    const list = renderIgnoreValues({
      warnings: 1,
      values: 1,
      brands: [],
      needsTranslation: [word],
      sentences: 0
    })
    expect(ignored(list)).toEqual([])
    expect(ignored(list.replace('#- ', '- '))).toEqual(['Say "hi"'])
  })
})
