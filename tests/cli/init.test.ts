import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { runCli } from '../../src/cli/run.js'
import { Selection } from '../../src/cli/select.js'
import { json } from '../helpers.js'
import { folder, git, repo } from './repo.js'

const plain = (_: unknown, text: string) => text
const ENTER = ['return']
const down = (n: number) => [...Array<string>(n).fill('down'), 'return']

// Answers in order, keys for a list; a question with no answer left fails the run
async function init(
  cwd: string,
  answers: (string | string[])[],
  argv = ['--init']
) {
  const out: string[] = []
  const err: string[] = []
  const asked: string[] = []
  const code = await runCli(argv, {
    cwd,
    version: '1.2.3',
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    style: plain,
    ask: async (question) => {
      asked.push(question)
      const answer = answers.shift()
      if (typeof answer !== 'string') {
        throw new Error(`No answer for: ${question}`)
      }
      return answer
    },
    select: async (request) => {
      asked.push(request.question)
      const keys = answers.shift()
      if (!Array.isArray(keys)) {
        throw new Error(`No keys for: ${request.question}`)
      }
      const selection = new Selection(request)
      out.push(selection.lines(plain).join('\n'))
      for (const name of keys) {
        if (selection.press({ name }) === 'answered') {
          out.push(selection.answered(plain))
          return selection.result
        }
        out.push(selection.lines(plain).join('\n'))
      }
      throw new Error(`Not answered: ${request.question}`)
    }
  })
  return { code, out: out.join('\n'), err: err.join('\n'), asked, answers }
}

const read = (root: string, path: string) =>
  readFileSync(join(root, path), 'utf8')

const LOCALES = {
  'locales/en.json': json({ hello: 'Hello' }),
  'locales/ar.json': json({ hello: 'مرحبا' })
}

function vueProject(files: Record<string, string> = {}) {
  return folder({
    'package.json': JSON.stringify({ dependencies: { 'vue-i18n': '^10' } }),
    ...LOCALES,
    ...files
  })
}

describe('--init', () => {
  it('needs a terminal', async () => {
    const out: string[] = []
    const err: string[] = []
    const code = await runCli(['--init'], {
      cwd: vueProject(),
      version: '1.2.3',
      out: (text) => out.push(text),
      err: (text) => err.push(text),
      style: (_, text) => text
    })
    expect(code).toBe(2)
    expect(err).toEqual(['--init asks questions, so run it in a terminal.'])
  })

  it('takes no other options', async () => {
    const result = await init(vueProject(), [], ['--init', '--all'])
    expect(result.code).toBe(2)
    expect(result.err).toBe(
      '--init asks for each setting, so it takes no other options.'
    )
  })

  it('confirms what it finds with Enter and writes the settings', async () => {
    const root = vueProject()
    const result = await init(root, ['', '', ENTER, '', ''])
    expect(result.code).toBe(0)
    expect(result.asked).toEqual([
      'Read the messages as vue-i18n, found in package.json? [Y/n] ',
      'Check locales/{locale}.json (ar, en)? [Y/n] ',
      'Which locale do the others translate from?',
      'Add a GitHub Action that checks each pull request? [y/N] ',
      'No Husky or Lefthook was found. Show how to check each commit and push with them? [y/N] '
    ])
    expect(result.out).toContain(
      '? Which locale do the others translate from? (↑↓ to move, Enter to confirm)\n' +
        '  ar\n' +
        '❯ en'
    )
    expect(result.out).toContain(
      '✓ Which locale do the others translate from? en'
    )
    expect(read(root, '.localeguard.yml')).toBe(
      'format: vue-i18n\nbase-locale: en\nfiles: locales/{locale}.json\n'
    )
    expect(result.out).toContain('Wrote .localeguard.yml')
    expect(result.out).toContain(
      'To check every file now: npx locale-guard-cli --all'
    )

    const check = await init(root, [], ['--all'])
    expect(check.code).toBe(0)
  })

  it('keeps the settings file unless told to replace it', async () => {
    const root = vueProject({
      '.localeguard.yml': 'files: old/{locale}.json\n'
    })
    const kept = await init(root, [''])
    expect(kept.code).toBe(0)
    expect(kept.out).toBe('Nothing was written.')
    expect(read(root, '.localeguard.yml')).toBe('files: old/{locale}.json\n')

    const replaced = await init(root, ['y', '', '', ENTER, '', ''])
    expect(replaced.code).toBe(0)
    expect(read(root, '.localeguard.yml')).toContain(
      'files: locales/{locale}.json'
    )
  })

  it('asks for the library when package.json names none, or two that differ', async () => {
    const none = folder(LOCALES)
    const picked = await init(none, [down(2), '', ENTER, '', ''])
    expect(picked.out).toContain(
      'No translation library was found in package.json. Which one reads your locale files?'
    )
    expect(picked.out).toContain('json (plain JSON or YAML, without a library)')
    expect(read(none, '.localeguard.yml')).toContain('format: next-intl')

    const mixed = folder({
      'package.json': JSON.stringify({
        dependencies: { 'vue-i18n': '1', i18next: '1' }
      }),
      ...LOCALES
    })
    const chosen = await init(mixed, [down(1), '', ENTER, '', ''])
    expect(chosen.out).toContain('❯ vue-i18n\n  i18next')
    expect(read(mixed, '.localeguard.yml')).toContain('format: i18next')
  })

  it('takes one library for two that read messages the same way', async () => {
    const root = folder({
      'package.json': JSON.stringify({
        dependencies: { '@nuxtjs/i18n': '1', 'vue-i18n': '1' }
      }),
      ...LOCALES
    })
    const result = await init(root, ['', '', ENTER, '', ''])
    expect(result.asked[0]).toBe(
      'Read the messages as vue-i18n, found in package.json? [Y/n] '
    )
  })

  it('checks the first place, and takes another one or all of them with a', async () => {
    const files = {
      'messages/en.json': json({ a: 'A' }),
      'messages/ar.json': json({ a: 'أ' }),
      'messages/fr.json': json({ a: 'A' })
    }
    const first = vueProject(files)
    const result = await init(first, ['', ENTER, ENTER, '', ''])
    expect(result.out).toContain(
      '? Which places should be checked? (↑↓ to move, Space to pick, a for all, Enter to confirm)\n' +
        '❯ ◉ messages/{locale}.json (ar, en, fr)\n' +
        '  ◯ locales/{locale}.json (ar, en)\n' +
        '    Another path, typed in'
    )
    expect(result.out).toContain(
      '✓ Which places should be checked? messages/{locale}.json'
    )
    expect(read(first, '.localeguard.yml')).toContain(
      'files: messages/{locale}.json'
    )

    const all = vueProject(files)
    const both = await init(all, ['', ['a', 'return'], ENTER, '', ''])
    expect(both.out).toContain(
      '✓ Which places should be checked? messages/{locale}.json, locales/{locale}.json'
    )
    expect(parse(read(all, '.localeguard.yml'))).toEqual({
      format: 'vue-i18n',
      'base-locale': 'en',
      files: ['messages/{locale}.json', 'locales/{locale}.json']
    })

    const one = vueProject(files)
    await init(one, ['', ['space', 'down', 'space', 'return'], ENTER, '', ''])
    expect(read(one, '.localeguard.yml')).toContain(
      'files: locales/{locale}.json'
    )
  })

  it('asks for the path until it finds locale files there', async () => {
    const root = folder({
      'package.json': JSON.stringify({ dependencies: { 'next-intl': '1' } }),
      'i18n/main-en.json': json({ a: 'A' })
    })
    const result = await init(root, [
      '',
      'i18n/main.json',
      'i18n/{locale}.json',
      'i18n/main-{locale}.json',
      ENTER,
      '',
      ''
    ])
    expect(result.code).toBe(0)
    expect(result.out).toContain('No locale files were found.')
    expect(result.out).toContain(
      'Pattern "i18n/main.json" must contain {locale}'
    )
    expect(result.out).toContain(
      'No locale files match i18n/{locale}.json. Check the path and try again.'
    )
    expect(read(root, '.localeguard.yml')).toBe(
      'format: next-intl\nbase-locale: en\nfiles: i18n/main-{locale}.json\n'
    )
  })

  it('takes several places with Space, and asks for one at least', async () => {
    const root = vueProject({
      'messages/en.json': json({ a: 'A' }),
      'messages/ar.json': json({ a: 'أ' }),
      'messages/fr.json': json({ a: 'A' }),
      'extra/en.json': json({ b: 'B' }),
      'extra/ar.json': json({ b: 'ب' })
    })
    const result = await init(root, [
      '',
      ['space', 'return', 'down', 'space', 'down', 'space', 'return'],
      ENTER,
      '',
      ''
    ])
    expect(result.out).toContain(
      '  ◯ locales/{locale}.json (ar, en)\n' +
        '    Another path, typed in\n' +
        'Pick at least one place with Space.'
    )
    expect(parse(read(root, '.localeguard.yml'))).toEqual({
      format: 'vue-i18n',
      'base-locale': 'en',
      files: ['extra/{locale}.json', 'locales/{locale}.json']
    })
  })

  it('takes several typed paths separated by commas', async () => {
    const root = folder({
      'package.json': '{}',
      'core/locales/en.yml': 'a: A\n',
      'i18n/locales/ar.yml': 'a: أ\n',
      'i18n/locales/fr.yml': 'a: A\n'
    })
    const result = await init(root, [
      down(9),
      'n',
      'core/locales/{locale}.yml, i18n/x/{locale}.yml',
      'core/locales/{locale}.yml, i18n/locales/{locale}.yml',
      ENTER,
      '',
      ''
    ])
    expect(result.out).toContain(
      'No locale files match i18n/x/{locale}.yml. Check the path and try again.'
    )
    expect(parse(read(root, '.localeguard.yml'))).toEqual({
      format: 'json',
      'base-locale': 'en',
      files: ['core/locales/{locale}.yml', 'i18n/locales/{locale}.yml']
    })
  })

  it('asks if a file named without a locale is the base, and its locale', async () => {
    const files = {
      'package.json': '{}',
      'lang/main.json': json({ a: 'A' }),
      'lang/main-ar.json': json({ a: 'أ' }),
      'lang/main-pt-BR.json': json({ a: 'A' })
    }
    const root = folder(files)
    const result = await init(root, [down(9), '', '', 'x', 'de', '', ''])
    expect(result.asked).toContain(
      'lang/main.json has no locale code in its name. Is it the file the others translate from? [Y/n] '
    )
    expect(result.out).toContain('x is not a locale code, such as en or pt-BR.')
    expect(parse(read(root, '.localeguard.yml'))).toEqual({
      format: 'json',
      'base-locale': 'de',
      files: 'lang/main-{locale}.json',
      'base-file': 'lang/main.json'
    })

    const other = folder(files)
    await init(other, [down(9), '', 'n', ENTER, '', ''])
    expect(parse(read(other, '.localeguard.yml'))).toEqual({
      format: 'json',
      'base-locale': 'ar',
      files: 'lang/main-{locale}.json'
    })
  })

  it('offers places that differ in one folder name as one, after each', async () => {
    const root = folder({
      'package.json': '{}',
      'plugins/chat-assets/lang/en.json': json({ a: 'A' }),
      'plugins/chat-assets/lang/ar.json': json({ a: 'أ' }),
      'plugins/mail-assets/lang/en.json': json({ b: 'B' }),
      'plugins/mail-assets/lang/ar.json': json({ b: 'ب' })
    })
    const result = await init(root, [
      down(9),
      ['space', 'down', 'down', 'space', 'return'],
      ENTER,
      '',
      ''
    ])
    expect(result.out).toContain(
      '❯ ◉ plugins/chat-assets/lang/{locale}.json (ar, en)\n' +
        '  ◯ plugins/mail-assets/lang/{locale}.json (ar, en)\n' +
        '  ◯ plugins/*-assets/lang/{locale}.json (ar, en)\n' +
        '    Another path, typed in'
    )
    expect(read(root, '.localeguard.yml')).toContain(
      'files: plugins/*-assets/lang/{locale}.json'
    )
  })

  it('starts on the first locale without en, and asks again on a wrong answer', async () => {
    const root = folder({
      'package.json': '{}',
      'locales/ar.json': json({ a: 'أ' }),
      'locales/fr.json': json({ a: 'A' })
    })
    const result = await init(root, [down(9), 'x', '', ENTER, 'n', ''])
    expect(result.code).toBe(0)
    expect(result.out).toContain('Type y or n.')
    expect(result.out).toContain('❯ ar\n  fr')
    expect(read(root, '.localeguard.yml')).toBe(
      'format: json\nbase-locale: ar\nfiles: locales/{locale}.json\n'
    )
  })

  it('writes the Action, but never over a workflow that is there', async () => {
    const root = vueProject()
    await init(root, ['', '', ENTER, 'y', ''])
    expect(read(root, '.github/workflows/locale-guard.yml')).toBe(
      [
        'name: Translations',
        '',
        'on: pull_request',
        '',
        'permissions:',
        '  contents: read',
        '  pull-requests: write',
        '',
        'jobs:',
        '  locale-guard:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v7',
        '      - uses: Mohamed-Almarag/locale-guard@v1',
        ''
      ].join('\n')
    )

    const used = vueProject({
      '.github/workflows/ci.yml':
        'steps:\n  - uses: mohamed-almarag/locale-guard@v1\n'
    })
    const result = await init(used, ['', '', ENTER, ''])
    expect(result.asked).not.toContain(
      'Add a GitHub Action that checks each pull request? [y/N] '
    )
    expect(result.out).toContain(
      'The Action is already in .github/workflows/ci.yml, so it was left as it is.'
    )

    const taken = vueProject({
      '.github/workflows/locale-guard.yml': 'name: Mine\n'
    })
    const kept = await init(taken, ['', '', ENTER, 'y', ''])
    expect(kept.out).toContain(
      '.github/workflows/locale-guard.yml is already there, so it was left as it is.'
    )
    expect(read(taken, '.github/workflows/locale-guard.yml')).toBe(
      'name: Mine\n'
    )
  })

  it('adds the Husky hooks after what is there, with the branch git knows', async () => {
    const root = repo({
      'package.json': JSON.stringify({ dependencies: { 'vue-i18n': '1' } }),
      ...LOCALES,
      '.husky/pre-commit': 'npm test\n'
    })
    git(root, 'update-ref', 'refs/remotes/origin/dev', 'HEAD')
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    git(
      root,
      'symbolic-ref',
      'refs/remotes/origin/HEAD',
      'refs/remotes/origin/main'
    )
    const result = await init(root, ['', '', ENTER, '', 'y', ENTER])
    expect(result.asked).toContain(
      'Add Husky hooks that check each commit and push? [y/N] '
    )
    expect(result.out).toContain(
      '? Which branch do your pull requests go to? (↑↓ to move, Enter to confirm)\n' +
        '  origin/dev\n' +
        '❯ origin/main\n' +
        '  main\n' +
        '  Another branch, typed in'
    )
    expect(result.out).toContain(
      '✓ Which branch do your pull requests go to? origin/main'
    )
    expect(read(root, '.husky/pre-commit')).toBe(
      'npm test\nnpx locale-guard-cli --staged\n'
    )
    expect(read(root, '.husky/pre-push')).toBe(
      '#!/usr/bin/env sh\nnpx locale-guard-cli --base origin/main\n'
    )
    expect(result.out).toContain('Added the check to .husky/pre-commit')
    expect(result.out).toContain('Wrote .husky/pre-push')
    if (process.platform !== 'win32') {
      expect(statSync(join(root, '.husky/pre-push')).mode & 0o111).not.toBe(0)
    }
  })

  it('leaves a Husky hook that already runs the check', async () => {
    const root = vueProject({
      '.husky/pre-commit': 'npx locale-guard-cli --staged\n',
      '.husky/pre-push': 'npx locale-guard-cli --base origin/dev\n'
    })
    const result = await init(root, ['', '', ENTER, '', 'y', 'origin/dev'])
    expect(result.asked).toContain(
      'Branch your pull requests go to (for example origin/main): '
    )
    expect(result.out).toContain('origin/dev could not be checked with git.')
    expect(result.out).toContain(
      '.husky/pre-commit already runs locale-guard-cli, so it was left as it is.'
    )
    expect(read(root, '.husky/pre-commit')).toBe(
      'npx locale-guard-cli --staged\n'
    )
  })

  it('starts on the typed line without the default branch, and asks again for one git does not know', async () => {
    const root = repo({
      'package.json': JSON.stringify({ dependencies: { 'vue-i18n': '1' } }),
      ...LOCALES
    })
    const result = await init(root, [
      '',
      '',
      ENTER,
      '',
      'y',
      ENTER,
      'y',
      'main'
    ])
    expect(result.out).toContain(
      '? Which branch do your pull requests go to? (↑↓ to move, Enter to confirm)\n' +
        '  main\n' +
        '❯ Another branch, typed in'
    )
    expect(result.out).toContain('No branch named y was found.')
    expect(
      result.asked.filter(
        (q) =>
          q === 'Branch your pull requests go to (for example origin/main): '
      )
    ).toHaveLength(2)
    expect(result.out).toContain('  npx locale-guard-cli --base main\n')
    expect(result.answers).toEqual([])
  })

  it('adds Lefthook hooks to a file without them, with the files glob', async () => {
    const root = vueProject({ 'lefthook.yml': 'output:\n  - summary\n' })
    const result = await init(root, ['', '', ENTER, '', 'y', 'origin/main'])
    const text = read(root, 'lefthook.yml')
    expect(text).toBe(
      [
        'output:',
        '  - summary',
        '',
        'pre-commit:',
        '  jobs:',
        '    - name: translations',
        '      glob: "locales/*.json"',
        '      run: npx locale-guard-cli --staged',
        '',
        'pre-push:',
        '  jobs:',
        '    - name: translations',
        '      run: npx locale-guard-cli --base origin/main',
        ''
      ].join('\n')
    )
    expect(parse(text)).toMatchObject({ output: ['summary'] })
    expect(result.out).toContain(
      'Then run npx lefthook install, so git runs the new hooks.'
    )
  })

  it('prints the Lefthook lines when the file has those hooks already', async () => {
    const before = 'pre-commit:\n  jobs:\n    - run: npm test\n'
    const root = vueProject({ 'lefthook.yml': before })
    const result = await init(root, ['', '', ENTER, '', 'y', 'origin/main'])
    expect(read(root, 'lefthook.yml')).toBe(before)
    expect(result.out).toContain(
      'lefthook.yml already has pre-commit or pre-push hooks, or is not YAML, so it was left as it is. Add these lines to it:'
    )
    expect(result.out).toContain('      run: npx locale-guard-cli --staged')
  })

  it('prints both examples without Husky or Lefthook, and writes none', async () => {
    const root = vueProject()
    const result = await init(root, ['', '', ENTER, '', 'y', 'origin/main'])
    expect(result.out).toContain(
      'With Husky, add this line to .husky/pre-commit:\n\n' +
        '  npx locale-guard-cli --staged\n\n' +
        'And this line to .husky/pre-push:\n\n' +
        '  npx locale-guard-cli --base origin/main\n'
    )
    expect(result.out).toContain(
      'With Lefthook, add these lines to lefthook.yml:'
    )
    expect(result.out).not.toContain('Wrote .husky')
  })
})
