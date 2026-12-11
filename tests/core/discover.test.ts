import { describe, expect, it } from 'vitest'
import {
  combinePatterns,
  findLibraries,
  findPatterns,
  localesOf
} from '../../src/core/discover.js'

const patterns = (paths: string[]) => findPatterns(paths).map((f) => f.pattern)

describe('findPatterns', () => {
  it('finds files named after their locale', () => {
    expect(
      findPatterns([
        'package.json',
        'tsconfig.json',
        'locales/en.json',
        'locales/ar.json',
        'locales/index.json'
      ])
    ).toEqual([
      { pattern: 'locales/{locale}.json', locales: ['ar', 'en'], files: 2 }
    ])
  })

  it('finds a folder for each locale', () => {
    expect(
      patterns([
        'public/locales/en/common.json',
        'public/locales/ar/common.json'
      ])
    ).toEqual(['public/locales/{locale}/*.json'])
  })

  it('reaches into nested folders with one pattern', () => {
    expect(
      findPatterns([
        'locales/en/common.json',
        'locales/en/admin/users.json',
        'locales/ar/common.json'
      ])
    ).toEqual([
      { pattern: 'locales/{locale}/**/*.json', locales: ['ar', 'en'], files: 3 }
    ])
  })

  it('finds the locale between dots, as Rails names its files', () => {
    expect(
      patterns([
        'config/locales/devise.en.yml',
        'config/locales/devise.ar.yml',
        'config/locales/en.yml',
        'config/locales/ar.yml',
        'config/locales/fr.yml'
      ])
    ).toEqual([
      'config/locales/{locale}.yml',
      'config/locales/devise.{locale}.yml'
    ])
  })

  it('needs two locales, so a lone folder or file is not taken for one', () => {
    expect(patterns(['locales/en.json'])).toEqual([])
    expect(patterns(['src/data.json', 'tests/data.json'])).toEqual([])
    expect(patterns(['src/app.json', 'src/lib.json', 'src/api.json'])).toEqual(
      []
    )
  })

  it('puts the place with the most locales first', () => {
    expect(
      patterns([
        'tests/fixtures/en.json',
        'tests/fixtures/ar.json',
        'messages/en.json',
        'messages/ar.json',
        'messages/fr.json'
      ])
    ).toEqual(['messages/{locale}.json', 'tests/fixtures/{locale}.json'])
  })

  it('finds the whole locale code after a hyphen', () => {
    expect(
      findPatterns([
        'lang/main.json',
        'lang/main-ar.json',
        'lang/main-pt-BR.json',
        'lang/main-zh-CN.json',
        'lang/vee-validate-ur.json'
      ])
    ).toEqual([
      {
        pattern: 'lang/main-{locale}.json',
        locales: ['ar', 'pt-BR', 'zh-CN'],
        files: 3
      }
    ])
  })

  it('keeps a locale with a region whole, without a hyphen pattern', () => {
    expect(
      patterns(['locales/es.json', 'locales/es-US.json', 'locales/fr-CA.json'])
    ).toEqual(['locales/{locale}.json'])
  })
})

describe('combinePatterns', () => {
  const combined = (paths: string[]) =>
    combinePatterns(findPatterns(paths), paths)

  it('joins places that differ in one folder name', () => {
    expect(
      combined([
        'plugins/chat-assets/lang/en.json',
        'plugins/chat-assets/lang/ar.json',
        'plugins/mail-assets/lang/en.json',
        'plugins/mail-assets/lang/ar.json',
        'plugins/mail-assets/lang/fr.json'
      ])
    ).toEqual([
      {
        pattern: 'plugins/*-assets/lang/{locale}.json',
        locales: ['ar', 'en', 'fr'],
        files: 5
      }
    ])
  })

  it('joins nothing when the file names differ, or one place is found', () => {
    expect(
      combined([
        'config/locales/en.yml',
        'config/locales/ar.yml',
        'config/locales/devise.en.yml',
        'config/locales/devise.ar.yml'
      ])
    ).toEqual([])
    expect(combined(['locales/en.json', 'locales/ar.json'])).toEqual([])
  })
})

describe('localesOf', () => {
  it('lists the locales the patterns read', () => {
    expect(
      localesOf(
        ['locales/{locale}.json', 'extra/{locale}.yml'],
        ['locales/en.json', 'locales/ar.json', 'extra/fr.yml', 'locales/x.json']
      )
    ).toEqual(['ar', 'en', 'fr'])
  })
})

describe('findLibraries', () => {
  it('reads dependencies and devDependencies, in the order of the formats', () => {
    expect(
      findLibraries({
        dependencies: { '@nuxtjs/i18n': '^9', nuxt: '^3' },
        devDependencies: { 'vue-i18n': '^10' }
      })
    ).toEqual(['vue-i18n', '@nuxtjs/i18n'])
  })

  it('skips names that are not translation libraries', () => {
    expect(
      findLibraries({ dependencies: { json: '1', icu: '1', formatjs: '1' } })
    ).toEqual([])
    expect(findLibraries(undefined)).toEqual([])
    expect(findLibraries({ dependencies: ['next-intl'] })).toEqual([])
  })
})
