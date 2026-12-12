import { resolve } from 'node:path'
import { analyze } from '../core/analyze.js'
import { markNew } from '../core/baseline.js'
import {
  CONFIG_FILE,
  type Config,
  type ConfigFile,
  FORMATS,
  parseConfig,
  readConfigFile
} from '../core/config.js'
import { loadProject, localFileSource } from '../core/loaders/index.js'
import { decide } from '../core/policy.js'
import {
  analyzeOptions,
  loadConfigFile,
  loadOptions
} from '../core/settings.js'
import { suggestIgnoreValues } from '../core/suggest-ignore-values.js'
import type { Issue, Project, Severity } from '../core/types.js'
import { renderIgnoreValues } from '../reporters/ignore-values.js'
import { analyzeBase, missingBase } from '../cli/project.js'

// Enough to fix in one go, without filling the agent's context
export const MAX_ISSUES = 100

export interface ListedIssue {
  severity: Severity
  locale: string
  check: string
  file: string
  line?: number
  key: string
  message: string
  hint?: string
  baseValue?: string
  isNew: boolean
}

export interface CheckResult {
  failed: boolean
  // Of the listed issues, before the limit
  errors: number
  warnings: number
  total: number
  existingNotShown: number
  notes: string[]
  issues: ListedIssue[]
}

export interface SuggestResult {
  notes: string[]
  // YAML to paste in .localeguard.yml, or why there is nothing to suggest
  text: string
  warnings: number
  values: number
  brands: number
  needsTranslation: number
  sentences: number
}

// A settings problem, returned to the agent as a tool error
export class ToolError extends Error {}

interface Loaded {
  root: string
  config: Config
  project: Project
  notes: string[]
}

// As written in .localeguard.yml or under `with:` in a workflow
export type SentSettings = Record<string, unknown> | string

// Action inputs that are not settings
const ACTION_ONLY = ['config-file', 'github-token']

async function load(root: string, sent?: SentSettings): Promise<Loaded> {
  const notes: string[] = []
  const file = await loadConfigFile(root, CONFIG_FILE)
  if (typeof file === 'string') throw new ToolError(file)
  const values = sentValues(sent)

  let parsed
  if (file) {
    // The owner's file wins over settings the agent worked out
    if (values) {
      notes.push(
        `The settings in ${CONFIG_FILE} were used, so the settings sent with this call were not.`
      )
    }
    parsed = parseConfig({}, file)
  } else if (values) {
    parsed = parseConfig(
      Object.fromEntries(
        Object.entries(values).filter(([name]) => !ACTION_ONLY.includes(name))
      ),
      await actionConfigFile(root, values['config-file'], notes)
    )
  } else {
    throw new ToolError(noSettings(root))
  }
  if (!parsed.ok) {
    throw new ToolError(
      ['Locale Guard settings are not valid:', ...parsed.errors].join('\n')
    )
  }
  const config = parsed.config
  const project = await loadProject(localFileSource(root), loadOptions(config))
  const problem = missingBase(project, config)
  if (problem) throw new ToolError(problem)

  if (project.skipped.length > 0) {
    notes.push(
      `Skipped files whose name is not a locale code: ${project.skipped.join(', ')}. Narrow "files" if one of them is a real locale.`
    )
  }
  return { root, config, project, notes }
}

// Undefined when nothing was sent
function sentValues(
  sent: SentSettings | undefined
): Record<string, unknown> | undefined {
  if (sent === undefined) return undefined
  let values = sent
  if (typeof sent === 'string') {
    const read = readConfigFile('settings', sent)
    if (typeof read === 'string') throw new ToolError(read)
    values = read.values
  }
  return Object.keys(values).length > 0
    ? (values as Record<string, unknown>)
    : undefined
}

// As the Action reads `config-file`: settings sent with the call win over it
async function actionConfigFile(
  root: string,
  path: unknown,
  notes: string[]
): Promise<ConfigFile | undefined> {
  if (path === undefined || path === '') return undefined
  if (typeof path !== 'string') {
    throw new ToolError(
      'Locale Guard settings are not valid:\nInvalid "config-file": expected text'
    )
  }
  const file = await loadConfigFile(root, path)
  if (typeof file === 'string') throw new ToolError(file)
  if (!file) {
    notes.push(
      `Settings file "${path}" was not found, so only the settings sent with this call were used.`
    )
  }
  return file
}

function noSettings(root: string): string {
  return [
    `No ${CONFIG_FILE} was found in ${root}. Call this tool again with settings, for example:`,
    '',
    '  "settings": { "files": "locales/{locale}.json", "format": "vue-i18n" }',
    '',
    'files: where the locale files are, with {locale} in place of the language code.',
    `format: the translation library, one of ${Object.keys(FORMATS).join(', ')}.`,
    'base-locale: the language the others are compared with, en when left out.',
    'If a GitHub workflow uses mohamed-almarag/locale-guard, send every setting under its with: as it is.',
    `To keep the settings for the next checks, they can be saved in ${CONFIG_FILE}, or the user can run npx locale-guard-cli --init in a terminal.`
  ].join('\n')
}

export async function checkTranslations(
  cwd: string,
  input: {
    path?: string
    all?: boolean
    base?: string
    settings?: SentSettings
  }
): Promise<CheckResult> {
  if (input.all && input.base) {
    throw new ToolError(
      'all checks every issue, so it cannot be used with base.'
    )
  }
  const { root, config, project, notes } = await load(
    resolve(cwd, input.path ?? '.'),
    input.settings
  )

  let issues = analyze(project, analyzeOptions(config))
  if (!input.all) {
    const ref = input.base ?? 'HEAD'
    const base = await analyzeBase(root, ref, config, !!input.base)
    if (base.status === 'not-found' && input.base) {
      throw new ToolError(
        `base "${input.base}" is not a branch, tag or commit in this repository.`
      )
    }
    if (base.status === 'ok') {
      issues = markNew(issues, base.issues)
      if (base.note) notes.push(base.note)
    } else notes.push(base.note)
  }

  const verdict = decide(issues, {
    failOn: config['fail-on'],
    failOnExisting: config['fail-on-existing']
  })
  // As the CLI lists them: existing issues only when they can fail the run
  const listed = config['fail-on-existing']
    ? issues
    : issues.filter((issue) => issue.isNew)
  const errors = listed.filter((issue) => issue.severity === 'error').length
  if (listed.length > MAX_ISSUES) {
    notes.push(
      `Only the first ${MAX_ISSUES} of ${listed.length} issues are listed, errors first. Fix them and check again to see the rest.`
    )
  }
  return {
    failed: verdict.failed,
    errors,
    warnings: listed.length - errors,
    total: listed.length,
    existingNotShown: issues.length - listed.length,
    notes,
    issues: listed.slice(0, MAX_ISSUES).map(toListed)
  }
}

function toListed(issue: Issue): ListedIssue {
  return {
    severity: issue.severity,
    locale: issue.locale,
    check: issue.check,
    file: issue.file,
    ...(issue.line ? { line: issue.line } : {}),
    key: issue.key,
    message: issue.message,
    ...(issue.hint ? { hint: issue.hint } : {}),
    ...(issue.baseValue !== undefined ? { baseValue: issue.baseValue } : {}),
    isNew: issue.isNew
  }
}

// Reads only: the settings file stays as it is
export async function suggestValues(
  cwd: string,
  input: { path?: string; settings?: SentSettings }
): Promise<SuggestResult> {
  const { config, project, notes } = await load(
    resolve(cwd, input.path ?? '.'),
    input.settings
  )
  const empty = {
    notes,
    warnings: 0,
    values: 0,
    brands: 0,
    needsTranslation: 0,
    sentences: 0
  }
  if (config['disable-checks'].includes('untranslated')) {
    return {
      ...empty,
      text: 'The untranslated check is turned off in disable-checks, so there is nothing to suggest.'
    }
  }
  const suggestion = suggestIgnoreValues(
    project,
    analyze(project, analyzeOptions(config))
  )
  if (suggestion.values === 0) {
    return {
      ...empty,
      text: 'No untranslated warnings, so there is nothing to suggest.'
    }
  }
  // Counts only: the YAML already lists each value with its locales
  return {
    notes,
    text: renderIgnoreValues(suggestion),
    warnings: suggestion.warnings,
    values: suggestion.values,
    brands: suggestion.brands.length,
    needsTranslation: suggestion.needsTranslation.length,
    sentences: suggestion.sentences
  }
}
