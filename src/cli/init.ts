import { existsSync, statSync } from 'node:fs'
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parse as parseYaml, stringify } from 'yaml'
import {
  CONFIG_FILE,
  FORMATS,
  parseConfig,
  readConfigFile
} from '../core/config.js'
import {
  LIBRARIES,
  combinePatterns,
  findLibraries,
  findPatterns,
  localesOf
} from '../core/discover.js'
import { localFileSource } from '../core/loaders/index.js'
import { isLocaleCode } from '../core/locale-code.js'
import { toGlob, validatePattern } from '../core/loaders/pattern.js'
import { defaultBranch } from './git.js'
import type { CliIO } from './run.js'

const INVALID = 2
const MAX_LISTED_LOCALES = 6
// Build output and installed code, besides the dot folders glob skips
const SKIPPED = ['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor']
const WORKFLOWS = '.github/workflows'
const WORKFLOW = `${WORKFLOWS}/locale-guard.yml`
const ACTION = 'mohamed-almarag/locale-guard@'
const CLI = 'locale-guard-cli'
const LEFTHOOK = [
  'lefthook.yml',
  'lefthook.yaml',
  '.lefthook.yml',
  '.lefthook.yaml',
  '.config/lefthook.yml',
  '.config/lefthook.yaml',
  'lefthook.json',
  '.lefthook.json',
  '.config/lefthook.json',
  'lefthook.jsonc',
  '.lefthook.jsonc',
  'lefthook.toml',
  '.lefthook.toml',
  '.config/lefthook.toml'
]

// Settings come from .localeguard.yml, so the workflow needs no inputs
const WORKFLOW_TEXT = `name: Translations

on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  locale-guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: Mohamed-Almarag/locale-guard@v1
`

interface Write {
  path: string
  text: string
  append?: boolean
}

// Asks every question first and writes at the end, so stopping writes nothing
export async function runInit(io: CliIO): Promise<number> {
  if (!io.ask) {
    io.err('--init asks questions, so run it in a terminal.')
    return INVALID
  }
  const prompt = new Prompt(io.ask, io)
  if (
    existsSync(join(io.cwd, CONFIG_FILE)) &&
    !(await prompt.confirm(
      `${CONFIG_FILE} is already here. Replace it?`,
      false
    ))
  ) {
    io.out('Nothing was written.')
    return 0
  }

  const source = localFileSource(io.cwd)
  const paths = (await source.glob(['**/*.{json,yml,yaml}'])).filter(
    (path) => !path.split('/').some((dir) => SKIPPED.includes(dir))
  )
  const library = await chooseLibrary(prompt, await packageJson(io.cwd))
  const files = await chooseFiles(prompt, paths, async (pattern) =>
    localesOf([pattern], await source.glob([toGlob(pattern)]))
  )
  const locales = localesOf(files, await source.glob(files.map(toGlob)))
  const baseFile = await chooseBaseFile(prompt, files, paths)
  const baseLocale = baseFile
    ? await localeOf(prompt, baseFile)
    : (locales[
        await prompt.choose(
          'Which locale do the others translate from?',
          locales,
          locales.includes('en') ? locales.indexOf('en') : undefined
        )
      ] ?? '')

  const writes: Write[] = [
    {
      path: CONFIG_FILE,
      text: settingsText(library, baseLocale, files, baseFile)
    }
  ]
  const notes: string[] = []
  const action = await existingAction(io.cwd)
  if (action)
    notes.push(`The Action is already in ${action}, so it was left as it is.`)
  else if (
    await prompt.confirm(
      'Add a GitHub Action that checks each pull request?',
      false
    )
  ) {
    if (existsSync(join(io.cwd, WORKFLOW))) {
      notes.push(`${WORKFLOW} is already there, so it was left as it is.`)
    } else writes.push({ path: WORKFLOW, text: WORKFLOW_TEXT })
  }
  await planHooks(io, prompt, files, writes, notes)

  for (const write of writes) await save(io.cwd, write)
  for (const write of writes) {
    io.out(`${write.append ? 'Added the check to' : 'Wrote'} ${write.path}`)
  }
  for (const note of notes) io.out(note)
  io.out('')
  io.out('To check every file now: npx locale-guard-cli --all')
  return 0
}

async function chooseLibrary(prompt: Prompt, pkg: unknown): Promise<string> {
  const found = findLibraries(pkg)
  const formats = new Set(found.map((name) => FORMATS[name]))
  if (formats.size === 1) {
    const [name] = found as [string]
    if (
      await prompt.confirm(
        `Read the messages as ${name}, found in package.json?`,
        true
      )
    ) {
      return name
    }
  }
  const options: string[] = formats.size > 1 ? found : [...LIBRARIES, 'json']
  const question =
    formats.size > 1
      ? 'package.json has libraries that write messages in different ways. Which one reads your locale files?'
      : found.length > 0
        ? 'Which library reads your locale files?'
        : 'No translation library was found in package.json. Which one reads your locale files?'
  const index = await prompt.choose(
    question,
    options.map((name) =>
      name === 'json' ? 'json (plain JSON or YAML, without a library)' : name
    )
  )
  return options[index] ?? 'json'
}

async function chooseFiles(
  prompt: Prompt,
  paths: string[],
  localesFor: (pattern: string) => Promise<string[]>
): Promise<string[]> {
  const separate = findPatterns(paths)
  const found = [...separate, ...combinePatterns(separate, paths)]
  if (found.length === 1) {
    const [only] = found as [(typeof found)[number]]
    if (
      await prompt.confirm(
        `Check ${only.pattern} (${listed(only.locales)})?`,
        true
      )
    ) {
      return [only.pattern]
    }
  } else if (found.length > 1) {
    const picked = await prompt.chooseSome(
      'Locale files were found in more than one place. Which ones should be checked? Pick one number, or several such as 1,3.',
      [
        ...found.map((f) => `${f.pattern} (${listed(f.locales)})`),
        'All of them',
        'Another path, typed in'
      ],
      found.length
    )
    if (picked[0] === found.length) return separate.map((f) => f.pattern)
    if (picked[0] !== found.length + 1) {
      return picked.map((index) => found[index]?.pattern ?? '')
    }
  } else prompt.say('No locale files were found.')

  for (;;) {
    const patterns = (
      await prompt.text(
        'Path of the locale files, with {locale} where the language code goes (for example locales/{locale}.json). Separate several paths with commas:'
      )
    )
      .split(',')
      .map((pattern) => pattern.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter(Boolean)
    const problems: string[] = []
    for (const pattern of patterns) {
      const problem = validatePattern(pattern)
      if (problem) problems.push(problem)
      else if ((await localesFor(pattern)).length === 0) {
        problems.push(
          `No locale files match ${pattern}. Check the path and try again.`
        )
      }
    }
    if (patterns.length > 0 && problems.length === 0) return patterns
    for (const problem of problems) prompt.say(problem)
  }
}

// `lang/main.json` next to `lang/main-{locale}.json` holds the base locale
async function chooseBaseFile(
  prompt: Prompt,
  files: string[],
  paths: string[]
): Promise<string | undefined> {
  if (files.length !== 1) return undefined
  const [pattern = ''] = files
  const path = pattern.replace(/[-_.]\{locale\}(?=\.[^/.]+$)/, '')
  if (path === pattern || path.includes('*') || !paths.includes(path)) {
    return undefined
  }
  return (await prompt.confirm(
    `${path} has no locale code in its name. Is it the file the others translate from?`,
    true
  ))
    ? path
    : undefined
}

async function localeOf(prompt: Prompt, path: string): Promise<string> {
  for (;;) {
    const answer =
      (await prompt.text(`Which locale is ${path} written in? [en]`, true)) ||
      'en'
    if (isLocaleCode(answer)) return answer
    prompt.say(`${answer} is not a locale code, such as en or pt-BR.`)
  }
}

async function planHooks(
  io: CliIO,
  prompt: Prompt,
  files: string[],
  writes: Write[],
  notes: string[]
): Promise<void> {
  const husky = isFolder(join(io.cwd, '.husky'))
  const lefthook = LEFTHOOK.find((name) => existsSync(join(io.cwd, name)))
  const tools = [husky && 'Husky', lefthook && 'Lefthook'].filter(
    (tool): tool is string => !!tool
  )
  const asked =
    tools.length > 0
      ? `Add ${tools.join(' or ')} hooks that check each commit and push?`
      : 'No Husky or Lefthook was found. Show how to check each commit and push with them?'
  if (!(await prompt.confirm(asked, false))) return

  const branch = await chooseBranch(io.cwd, prompt)
  const tool =
    tools.length > 1
      ? tools[await prompt.choose('Which one runs your git hooks?', tools)]
      : tools[0]
  const commit = `npx ${CLI} --staged`
  const push = `npx ${CLI} --base ${branch}`

  if (tool === 'Husky') {
    for (const [hook, command] of [
      ['pre-commit', commit],
      ['pre-push', push]
    ] as const) {
      const path = `.husky/${hook}`
      const text = await readText(join(io.cwd, path))
      if (text === undefined) {
        writes.push({ path, text: `#!/usr/bin/env sh\n${command}\n` })
      } else if (text.includes(CLI)) {
        notes.push(`${path} already runs ${CLI}, so it was left as it is.`)
      } else {
        writes.push({
          path,
          text: `${text.endsWith('\n') || !text ? '' : '\n'}${command}\n`,
          append: true
        })
      }
    }
    return
  }

  const snippet = lefthookText(files, commit, push)
  if (tool === 'Lefthook' && lefthook) {
    const text = (await readText(join(io.cwd, lefthook))) ?? ''
    if (text.includes(CLI)) {
      notes.push(`${lefthook} already runs ${CLI}, so it was left as it is.`)
      return
    }
    if (/\.ya?ml$/.test(lefthook) && hasNoHooks(text)) {
      writes.push({
        path: lefthook,
        text: `${text.endsWith('\n') || !text ? '' : '\n'}\n${snippet}`,
        append: true
      })
      notes.push('Then run npx lefthook install, so git runs the new hooks.')
      return
    }
    notes.push(
      `${lefthook} already has pre-commit or pre-push hooks, or is not YAML, so it was left as it is. Add these lines to it:`,
      '',
      snippet
    )
    return
  }

  notes.push(
    'With Husky, add this line to .husky/pre-commit:',
    '',
    `  ${commit}`,
    '',
    'And this line to .husky/pre-push:',
    '',
    `  ${push}`,
    '',
    'With Lefthook, add these lines to lefthook.yml:',
    '',
    snippet
  )
}

async function chooseBranch(cwd: string, prompt: Prompt): Promise<string> {
  const found = await defaultBranch(cwd)
  if (
    found &&
    (await prompt.confirm(`Compare each push with ${found}?`, true))
  ) {
    return found
  }
  return prompt.text(
    'Branch your pull requests go to (for example origin/main):'
  )
}

// The pre-commit glob skips the check when no locale file is staged
function lefthookText(files: string[], commit: string, push: string): string {
  const glob =
    files.length === 1
      ? [`      glob: ${JSON.stringify(toGlob(files[0] ?? ''))}`]
      : []
  return [
    'pre-commit:',
    '  jobs:',
    '    - name: translations',
    ...glob,
    `      run: ${commit}`,
    '',
    'pre-push:',
    '  jobs:',
    '    - name: translations',
    `      run: ${push}`,
    ''
  ].join('\n')
}

// A second pre-commit key would break the file
function hasNoHooks(text: string): boolean {
  try {
    const values: unknown = parseYaml(text)
    if (values === null || values === undefined) return true
    if (typeof values !== 'object' || Array.isArray(values)) return false
    return !('pre-commit' in values) && !('pre-push' in values)
  } catch {
    return false
  }
}

function settingsText(
  format: string,
  baseLocale: string,
  files: string[],
  baseFile?: string
): string {
  const text = stringify({
    format,
    'base-locale': baseLocale,
    files: files.length === 1 ? files[0] : files,
    ...(baseFile ? { 'base-file': baseFile } : {})
  })
  const file = readConfigFile(CONFIG_FILE, text)
  const parsed = typeof file === 'string' ? undefined : parseConfig({}, file)
  if (!parsed?.ok) throw new Error(`Could not write valid settings:\n${text}`)
  return text
}

async function existingAction(cwd: string): Promise<string | undefined> {
  let names: string[]
  try {
    names = await readdir(join(cwd, WORKFLOWS))
  } catch {
    return undefined
  }
  for (const name of names.filter((n) => /\.ya?ml$/.test(n)).sort()) {
    const text = await readText(join(cwd, WORKFLOWS, name))
    if (text?.toLowerCase().includes(ACTION)) return `${WORKFLOWS}/${name}`
  }
  return undefined
}

async function packageJson(cwd: string): Promise<unknown> {
  try {
    return JSON.parse((await readText(join(cwd, 'package.json'))) ?? '')
  } catch {
    return undefined
  }
}

async function save(cwd: string, write: Write): Promise<void> {
  const path = join(cwd, write.path)
  await mkdir(dirname(path), { recursive: true })
  const before = write.append ? ((await readText(path)) ?? '') : ''
  await writeFile(path, `${before}${write.text}`)
  // Git runs a hook only when it can execute it
  if (!write.append && write.path.startsWith('.husky/'))
    await chmod(path, 0o755)
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return undefined
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function listed(locales: string[]): string {
  return locales.length > MAX_LISTED_LOCALES
    ? `${locales.length} locales`
    : locales.join(', ')
}

class Prompt {
  constructor(
    private readonly ask: (question: string) => Promise<string>,
    private readonly io: CliIO
  ) {}

  say(text: string): void {
    this.io.out(text)
  }

  async confirm(question: string, yes: boolean): Promise<boolean> {
    for (;;) {
      const answer = (await this.ask(`${question} ${yes ? '[Y/n]' : '[y/N]'} `))
        .trim()
        .toLowerCase()
      if (!answer) return yes
      if (answer === 'y' || answer === 'yes') return true
      if (answer === 'n' || answer === 'no') return false
      this.say('Type y or n.')
    }
  }

  // The index of the option, `suggested` on Enter
  async choose(
    question: string,
    options: string[],
    suggested?: number
  ): Promise<number> {
    this.say(question)
    options.forEach((option, i) => this.say(`  ${i + 1}) ${option}`))
    for (;;) {
      const answer = (
        await this.ask(
          suggested === undefined ? 'Number: ' : `Number [${suggested + 1}]: `
        )
      ).trim()
      if (!answer && suggested !== undefined) return suggested
      const number = Number(answer)
      if (Number.isInteger(number) && number >= 1 && number <= options.length) {
        return number - 1
      }
      this.say(`Type a number from 1 to ${options.length}.`)
    }
  }

  // Indexes of the options; one from `alone` on is never taken with others
  async chooseSome(
    question: string,
    options: string[],
    alone: number
  ): Promise<number[]> {
    this.say(question)
    options.forEach((option, i) => this.say(`  ${i + 1}) ${option}`))
    for (;;) {
      const numbers = (await this.ask('Number: '))
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .map(Number)
      const valid = numbers.every(
        (n) => Number.isInteger(n) && n >= 1 && n <= options.length
      )
      const picked = [...new Set(numbers.map((n) => n - 1))]
      if (valid && picked.length === 1) return picked
      if (valid && picked.length > 1 && picked.every((i) => i < alone)) {
        return picked
      }
      this.say(
        `Type a number from 1 to ${options.length}, or several from 1 to ${alone} such as 1,3.`
      )
    }
  }

  async text(question: string, empty = false): Promise<string> {
    for (;;) {
      const answer = (await this.ask(`${question} `)).trim()
      if (answer || empty) return answer
    }
  }
}
