import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { describe, expect, it } from 'vitest'
import { runCli } from '../../src/cli/run.js'
import { createServer, projectFolder } from '../../src/mcp/server.js'
import {
  type CheckResult,
  MAX_ISSUES,
  type SuggestResult
} from '../../src/mcp/tools.js'
import { folder, git, repo, write } from '../cli/repo.js'
import { json } from '../helpers.js'

async function connect(cwd: string) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await createServer('1.2.3', cwd).connect(serverSide)
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(clientSide)
  return client
}

async function call(
  cwd: string,
  name: string,
  args: Record<string, unknown> = {}
) {
  const client = await connect(cwd)
  const result = (await client.callTool({
    name,
    arguments: args
  })) as CallToolResult
  await client.close()
  const [content] = result.content
  return {
    isError: result.isError ?? false,
    text: content?.type === 'text' ? content.text : '',
    data: result.structuredContent as Data | undefined
  }
}

type Data = Partial<CheckResult & SuggestResult>

const CONFIG = '.localeguard.yml'

// ar already misses `old` in the first commit
function project() {
  return repo({
    [CONFIG]: 'files: locales/{locale}.json\n',
    'locales/en.json': json({ old: 'Old', a: 'A' }),
    'locales/ar.json': json({ a: 'أ' })
  })
}

describe('MCP server', () => {
  it('lists the two read-only tools', async () => {
    const client = await connect(folder())
    const { tools } = await client.listTools()
    await client.close()
    expect(tools.map((tool) => tool.name)).toEqual([
      'check_translations',
      'suggest_ignore_values'
    ])
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true)
      expect(tool.outputSchema).toBeDefined()
      // The example names base-locale, so an agent does not guess "base"
      expect(tool.inputSchema.properties?.settings).toMatchObject({
        description: expect.stringContaining('"base-locale": "en"')
      })
    }
  })

  it('reports its version', async () => {
    const client = await connect(folder())
    expect(client.getServerVersion()).toMatchObject({
      name: 'locale-guard',
      version: '1.2.3'
    })
    await client.close()
  })
})

describe('projectFolder', () => {
  it('takes the project folder that Claude Code gives', () => {
    expect(projectFolder({ CLAUDE_PROJECT_DIR: '/work/shop' }, '/plugin')).toBe(
      '/work/shop'
    )
  })

  it('keeps the folder the server runs in without it', () => {
    expect(projectFolder({}, '/work/shop')).toBe('/work/shop')
    expect(projectFolder({ CLAUDE_PROJECT_DIR: '' }, '/work/shop')).toBe(
      '/work/shop'
    )
  })
})

describe('check_translations', () => {
  it('lists issues added since the last commit only', async () => {
    const root = project()
    write(root, {
      'locales/en.json': json({ old: 'Old', a: 'A', fresh: 'New' })
    })

    const { isError, data, text } = await call(root, 'check_translations')
    expect(isError).toBe(false)
    expect(data).toMatchObject({
      failed: true,
      errors: 1,
      warnings: 0,
      total: 1,
      existingNotShown: 1,
      notes: []
    })
    expect(data?.issues).toEqual([
      {
        severity: 'error',
        locale: 'ar',
        check: 'missing-keys',
        file: 'locales/ar.json',
        line: 1,
        key: 'fresh',
        message: 'Missing key `fresh`',
        baseValue: 'New',
        isNew: true
      }
    ])
    // The same JSON for clients that read only the text
    expect(JSON.parse(text)).toEqual(data)
  })

  it('passes when only old issues are left', async () => {
    const { data } = await call(project(), 'check_translations')
    expect(data).toMatchObject({ failed: false, total: 0, issues: [] })
    expect(data?.existingNotShown).toBe(1)
  })

  it('lists every issue with all', async () => {
    const { data } = await call(project(), 'check_translations', {
      all: true
    })
    expect(data).toMatchObject({ failed: true, total: 1, existingNotShown: 0 })
    expect(data?.issues?.[0]?.key).toBe('old')
  })

  it('compares with a branch as a pull request does', async () => {
    const root = project()
    git(root, 'checkout', '-q', '-b', 'feature')
    write(root, {
      'locales/en.json': json({ old: 'Old', a: 'A', fresh: 'New' })
    })
    git(root, 'commit', '-qam', 'fresh')

    expect((await call(root, 'check_translations')).data?.total).toBe(0)
    const { data } = await call(root, 'check_translations', { base: 'main' })
    expect(data?.issues?.map((issue) => issue.key)).toEqual(['fresh'])
  })

  it('takes the project folder from path', async () => {
    const root = project()
    const { data } = await call(folder(), 'check_translations', {
      path: root,
      all: true
    })
    expect(data?.total).toBe(1)
  })

  it('notes that every issue is checked outside git', async () => {
    const root = folder({
      [CONFIG]: 'files: locales/{locale}.json\n',
      'locales/en.json': json({ a: 'A', b: 'B' }),
      'locales/ar.json': json({ a: 'أ' })
    })
    const { data } = await call(root, 'check_translations')
    expect(data?.total).toBe(1)
    expect(data?.notes).toEqual([
      'This folder is not in a git repository, so every issue is checked.'
    ])
  })

  it('keeps hints and follows fail-on', async () => {
    const root = folder({
      [CONFIG]: 'files: locales/{locale}.json\nfail-on: never\n',
      'locales/en.json': json({ title: 'Title' }),
      'locales/ar.json': json({ Title: 'عنوان' })
    })
    const { data } = await call(root, 'check_translations')
    expect(data).toMatchObject({ failed: false, errors: 1, warnings: 1 })
    expect(data?.issues?.[1]).toMatchObject({
      check: 'extra-keys',
      hint: 'Did you mean `title`?'
    })
  })

  it(`lists only the first ${MAX_ISSUES} issues, errors first`, async () => {
    const keys = Array.from({ length: MAX_ISSUES + 20 }, (_, i) => `k${i}`)
    const root = folder({
      [CONFIG]: 'files: locales/{locale}.json\n',
      'locales/en.json': json(Object.fromEntries(keys.map((k) => [k, k]))),
      'locales/ar.json': json({ k0: 'ك', extra: 'زيادة' })
    })
    const { data } = await call(root, 'check_translations')
    expect(data).toMatchObject({
      total: MAX_ISSUES + 20,
      errors: MAX_ISSUES + 19,
      warnings: 1
    })
    expect(data?.issues).toHaveLength(MAX_ISSUES)
    expect(data?.issues?.every((i) => i.severity === 'error')).toBe(true)
    expect(data?.notes).toContain(
      `Only the first ${MAX_ISSUES} of ${MAX_ISSUES + 20} issues are listed, errors first. Fix them and check again to see the rest.`
    )
  })

  it('explains how to send settings without a settings file', async () => {
    const root = folder({ 'locales/en.json': json({ a: 'A' }) })
    const { isError, text } = await call(root, 'check_translations')
    expect(isError).toBe(true)
    expect(text).toBe(
      [
        `No ${CONFIG} was found in ${root}. Call this tool again with settings, for example:`,
        '',
        '  "settings": { "files": "locales/{locale}.json", "format": "vue-i18n" }',
        '',
        'files: where the locale files are, with {locale} in place of the language code.',
        'format: the translation library, one of vue-i18n, @nuxtjs/i18n, icu, next-intl, use-intl, react-intl, formatjs, json, i18next, react-i18next, next-i18next, i18next-vue.',
        'base-locale: the language the others are compared with, en when left out.',
        'If a GitHub workflow uses mohamed-almarag/locale-guard, send every setting under its with: as it is.',
        `To keep the settings for the next checks, they can be saved in ${CONFIG}, or the user can run npx locale-guard-cli --init in a terminal.`
      ].join('\n')
    )
  })

  it('treats empty settings as none', async () => {
    const root = folder({ 'locales/en.json': json({ a: 'A' }) })
    const { isError, text } = await call(root, 'check_translations', {
      settings: {}
    })
    expect(isError).toBe(true)
    expect(text).toContain(`No ${CONFIG} was found`)
  })

  it('reports invalid settings as an error', async () => {
    const root = folder({
      [CONFIG]: 'files: locales/{locale}.json\nfail-on: soon\n'
    })
    const { isError, text } = await call(root, 'check_translations')
    expect(isError).toBe(true)
    expect(text).toContain('Locale Guard settings are not valid:')
  })

  it('reports a missing base locale as an error', async () => {
    const root = folder({
      [CONFIG]: 'files: locales/{locale}.json\n',
      'locales/fr.json': json({ a: 'A' })
    })
    const { isError, text } = await call(root, 'check_translations')
    expect(isError).toBe(true)
    expect(text).toBe(
      'Base locale "en" was not found. Found: fr. Check "base-locale" and "files".'
    )
  })

  it('reports an unknown base branch as an error', async () => {
    const { isError, text } = await call(project(), 'check_translations', {
      base: 'nope'
    })
    expect(isError).toBe(true)
    expect(text).toBe(
      'base "nope" is not a branch, tag or commit in this repository.'
    )
  })

  it('does not take all with base', async () => {
    const { isError, text } = await call(project(), 'check_translations', {
      all: true,
      base: 'main'
    })
    expect(isError).toBe(true)
    expect(text).toBe('all checks every issue, so it cannot be used with base.')
  })
})

describe('settings sent with the call', () => {
  // Every issue, as the folder is outside git
  const locales = {
    'i18n/en.json': json({ title: 'Title', brand: 'Acme', save: 'Save' }),
    'i18n/ar.json': json({ brand: 'Acme', save: 'حفظ' })
  }

  it('checks without a settings file and writes nothing', async () => {
    const root = folder(locales)
    const { isError, data } = await call(root, 'check_translations', {
      settings: { files: 'i18n/{locale}.json', format: 'vue-i18n' }
    })
    expect(isError).toBe(false)
    expect(data).toMatchObject({ failed: true, errors: 1, warnings: 1 })
    expect(data?.issues?.[0]).toMatchObject({ key: 'title' })
    expect(readdirSync(root)).toEqual(['i18n'])
  })

  it('reads them as YAML text too', async () => {
    const { data } = await call(folder(locales), 'check_translations', {
      settings: 'files: i18n/{locale}.json\nignore-values: Acme\n'
    })
    expect(data).toMatchObject({ errors: 1, warnings: 0 })
  })

  it('takes every input of a workflow as it is', async () => {
    const root = folder({
      ...locales,
      '.github/locale-guard.yml': 'fail-on: never\nignore-values: Acme\n'
    })
    const { isError, data } = await call(root, 'check_translations', {
      settings: {
        files: 'i18n/{locale}.json',
        format: 'vue-i18n',
        'fail-on': 'warning',
        comment: 'false',
        'config-file': '.github/locale-guard.yml',
        'github-token': 'token'
      }
    })
    expect(isError).toBe(false)
    // fail-on sent with the call wins over the config file, as in the Action
    expect(data).toMatchObject({ failed: true, errors: 1, warnings: 0 })
  })

  it('notes a config-file that is not there', async () => {
    const { data } = await call(folder(locales), 'check_translations', {
      settings: { files: 'i18n/{locale}.json', 'config-file': 'nope.yml' }
    })
    expect(data?.notes).toContain(
      'Settings file "nope.yml" was not found, so only the settings sent with this call were used.'
    )
  })

  it('uses the settings file over them', async () => {
    const root = folder({
      ...locales,
      [CONFIG]: 'files: i18n/{locale}.json\nignore-values: Acme\n'
    })
    const { data } = await call(root, 'check_translations', {
      settings: { files: 'nope/{locale}.json' }
    })
    expect(data).toMatchObject({ errors: 1, warnings: 0 })
    expect(data?.notes).toContain(
      `The settings in ${CONFIG} were used, so the settings sent with this call were not.`
    )
  })

  it('reports invalid settings as an error', async () => {
    const { isError, text } = await call(
      folder(locales),
      'check_translations',
      {
        settings: { files: 'i18n/{locale}.json', colour: 'red' }
      }
    )
    expect(isError).toBe(true)
    expect(text).toBe(
      'Locale Guard settings are not valid:\nUnknown setting "colour"'
    )
  })

  it('reports invalid YAML as an error', async () => {
    const { isError, text } = await call(
      folder(locales),
      'check_translations',
      {
        settings: 'files: [i18n'
      }
    )
    expect(isError).toBe(true)
    expect(text).toMatch(/^settings is not valid YAML: /)
  })

  it('works for suggest_ignore_values', async () => {
    const root = folder(locales)
    const { isError, data } = await call(root, 'suggest_ignore_values', {
      settings: { files: 'i18n/{locale}.json' }
    })
    expect(isError).toBe(false)
    expect(data?.text).toContain('  - "Acme"  # same in ar')
    expect(readdirSync(root)).toEqual(['i18n'])
  })
})

describe('suggest_ignore_values', () => {
  const files = {
    [CONFIG]: 'files: locales/{locale}.json\n',
    'locales/en.json': json({ brand: 'Acme', ok: 'OK', save: 'Save' }),
    'locales/ar.json': json({ brand: 'Acme', ok: 'OK', save: 'حفظ' }),
    'locales/fa.json': json({ brand: 'Acme', ok: 'باشه', save: 'Save' })
  }

  it('returns the YAML list and its values', async () => {
    const root = folder(files)
    const { isError, data } = await call(root, 'suggest_ignore_values')
    expect(isError).toBe(false)
    expect(data?.text).toContain('ignore-values:')
    expect(data?.text).toContain('  - "Acme"  # same in ar, fa')
    expect(data).toMatchObject({
      warnings: 4,
      values: 3,
      brands: 1,
      needsTranslation: 2,
      sentences: 0
    })
    // The same list the CLI prints
    const out: string[] = []
    await runCli(['--suggest-ignore-values'], {
      cwd: root,
      version: '0',
      out: (text) => out.push(text),
      err: () => {},
      style: (_, text) => text
    })
    expect(out[0]).toBe(data?.text)
  })

  it('does not change the settings file', async () => {
    const root = folder(files)
    await call(root, 'suggest_ignore_values')
    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(files[CONFIG])
    expect(readdirSync(root).sort()).toEqual([CONFIG, 'locales'])
  })

  it('says when there is nothing to suggest', async () => {
    const root = folder({
      [CONFIG]: 'files: locales/{locale}.json\n',
      'locales/en.json': json({ save: 'Save' }),
      'locales/ar.json': json({ save: 'حفظ' })
    })
    const { data } = await call(root, 'suggest_ignore_values')
    expect(data).toMatchObject({
      text: 'No untranslated warnings, so there is nothing to suggest.',
      brands: 0,
      needsTranslation: 0
    })
  })

  it('says when the untranslated check is off', async () => {
    const root = folder({
      ...files,
      [CONFIG]: 'files: locales/{locale}.json\ndisable-checks: [untranslated]\n'
    })
    const { data } = await call(root, 'suggest_ignore_values')
    expect(data?.text).toBe(
      'The untranslated check is turned off in disable-checks, so there is nothing to suggest.'
    )
  })
})
