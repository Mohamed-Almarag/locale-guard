import { describe, expect, it } from 'vitest'
import {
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
