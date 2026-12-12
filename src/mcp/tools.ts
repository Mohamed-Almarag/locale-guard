import { resolve } from 'node:path'
import { analyze } from '../core/analyze.js'
import { markNew } from '../core/baseline.js'
import { CONFIG_FILE, type Config, parseConfig } from '../core/config.js'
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

async function load(root: string): Promise<Loaded> {
  const file = await loadConfigFile(root, CONFIG_FILE)
  if (typeof file === 'string') throw new ToolError(file)
  if (!file) {
    throw new ToolError(
      [
        `No ${CONFIG_FILE} was found in ${root}. Add one next to package.json with the locale files, for example:`,
        '',
        '  files: locales/{locale}.json',
        '',
        'or ask the user to run npx locale-guard-cli --init in a terminal.'
      ].join('\n')
    )
  }
  const parsed = parseConfig({}, file)
  if (!parsed.ok) {
    throw new ToolError(
      ['Locale Guard settings are not valid:', ...parsed.errors].join('\n')
    )
  }
  const config = parsed.config
  const project = await loadProject(localFileSource(root), loadOptions(config))
  const problem = missingBase(project, config)
  if (problem) throw new ToolError(problem)

  const notes: string[] = []
  if (project.skipped.length > 0) {
    notes.push(
      `Skipped files whose name is not a locale code: ${project.skipped.join(', ')}. Narrow "files" if one of them is a real locale.`
    )
  }
  return { root, config, project, notes }
}

export async function checkTranslations(
  cwd: string,
  input: { path?: string; all?: boolean; base?: string }
): Promise<CheckResult> {
  if (input.all && input.base) {
    throw new ToolError(
      'all checks every issue, so it cannot be used with base.'
    )
  }
  const { root, config, project, notes } = await load(
    resolve(cwd, input.path ?? '.')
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
  input: { path?: string }
): Promise<SuggestResult> {
  const { config, project, notes } = await load(resolve(cwd, input.path ?? '.'))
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
