import { analyze } from '../core/analyze.js'
import type { Config } from '../core/config.js'
import { loadProject } from '../core/loaders/index.js'
import { analyzeOptions, loadOptions } from '../core/settings.js'
import type { Issue, Project } from '../core/types.js'
import { commitFileSource, forkPoint, resolveCommit } from './git.js'

// Shared by the CLI and the MCP server
export function missingBase(
  project: Project,
  config: Config
): string | undefined {
  const baseLocale = config['base-locale']
  if (project.locales.has(baseLocale)) return undefined
  if (config['base-file']) {
    return `Base file "${config['base-file']}" was not found. Check "base-file".`
  }
  const found = [...project.locales.keys()]
  return found.length
    ? `Base locale "${baseLocale}" was not found. Found: ${found.join(', ')}. Check "base-locale" and "files".`
    : `No locale files match ${config.files.map((p) => `"${p}"`).join(', ')}. Check "files".`
}

export type BaseResult =
  | { status: 'ok'; issues: Issue[]; note?: string }
  | { status: 'not-found' | 'skipped'; note: string }

export async function analyzeBase(
  cwd: string,
  ref: string,
  config: Config,
  branch: boolean
): Promise<BaseResult> {
  const commit = await resolveCommit(cwd, ref)
  if (!commit.ok) {
    return {
      status: commit.reason === 'no-git' ? 'skipped' : 'not-found',
      note:
        commit.reason === 'no-git'
          ? 'This folder is not in a git repository, so every issue is checked.'
          : 'There is no commit yet, so every issue is checked.'
    }
  }
  // A branch is compared from where this one started, as a pull request is
  const start = branch ? await forkPoint(cwd, commit.sha) : commit.sha
  try {
    const source = await commitFileSource(
      cwd,
      start ?? commit.sha,
      patternsOf(config)
    )
    const project = await loadProject(source, loadOptions(config))
    return {
      status: 'ok',
      issues: analyze(project, analyzeOptions(config)),
      note: start
        ? undefined
        : `Could not find where this branch started from ${ref} (no shared history, or a shallow clone), so it is compared with ${ref} itself.`
    }
  } catch (error) {
    return {
      status: 'skipped',
      note: `Could not read the locale files of ${ref}, so every issue is checked. ${error instanceof Error ? error.message : ''}`
    }
  }
}

export function patternsOf(config: Config): string[] {
  return config['base-file']
    ? [...config.files, config['base-file']]
    : config.files
}
