import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  commitFileSource,
  forkPoint,
  resolveCommit,
  stagedFileSource
} from '../../src/cli/git.js'
import { folder, git, repo, write } from './repo.js'

describe('forkPoint', () => {
  const sha = (root: string, ref: string) => git(root, 'rev-parse', ref).trim()

  it('finds where HEAD branched from a commit that moved on', async () => {
    const root = repo({ 'a.txt': 'a' })
    const start = sha(root, 'HEAD')
    git(root, 'checkout', '-q', '-b', 'feature')
    git(root, 'checkout', '-q', 'main')
    write(root, { 'a.txt': 'b' })
    git(root, 'commit', '-q', '-am', 'moved')
    git(root, 'checkout', '-q', 'feature')
    write(root, { 'a.txt': 'c' })
    git(root, 'commit', '-q', '-am', 'feature')

    expect(await forkPoint(root, sha(root, 'main'))).toBe(start)
  })

  it('finds nothing without a shared history', async () => {
    const root = repo({ 'a.txt': 'a' })
    git(root, 'checkout', '-q', '--orphan', 'other')
    git(root, 'commit', '-q', '-m', 'unrelated')

    expect(await forkPoint(root, sha(root, 'main'))).toBeUndefined()
  })
})

describe('resolveCommit', () => {
  it('finds a branch, a tag or a commit', async () => {
    const root = repo({ 'a.txt': 'a' })
    git(root, 'tag', 'v1')
    const sha = git(root, 'rev-parse', 'HEAD').trim()

    for (const ref of ['HEAD', 'main', 'v1', sha.slice(0, 7)]) {
      expect(await resolveCommit(root, ref)).toEqual({ ok: true, sha })
    }
  })

  it('tells a missing ref from a folder without git', async () => {
    const root = repo({ 'a.txt': 'a' })
    expect(await resolveCommit(root, 'nope')).toEqual({
      ok: false,
      reason: 'not-found'
    })
    expect(await resolveCommit(folder(), 'HEAD')).toEqual({
      ok: false,
      reason: 'no-git'
    })
  })

  it('finds nothing before the first commit', async () => {
    const root = folder()
    git(root, 'init', '-q')
    expect(await resolveCommit(root, 'HEAD')).toEqual({
      ok: false,
      reason: 'not-found'
    })
  })

  it('does not read a ref as an option', async () => {
    const root = repo({ 'a.txt': 'a' })
    expect(await resolveCommit(root, '--all')).toEqual({
      ok: false,
      reason: 'not-found'
    })
  })
})

describe('commitFileSource', () => {
  it('reads the committed files, not the working tree', async () => {
    const root = repo({
      'locales/en.json': '{"a":"A"}',
      'locales/ar.json': '{"a":"أ"}',
      'src/app.ts': ''
    })
    write(root, { 'locales/en.json': '{"a":"changed"}' })
    const sha = git(root, 'rev-parse', 'HEAD').trim()

    const source = await commitFileSource(root, sha, ['locales/{locale}.json'])
    expect((await source.glob(['locales/*.json'])).sort()).toEqual([
      'locales/ar.json',
      'locales/en.json'
    ])
    expect(await source.read('locales/en.json')).toBe('{"a":"A"}')
    expect(await source.read('locales/ar.json')).toBe('{"a":"أ"}')
  })

  it('uses paths relative to a subfolder, as the working tree does', async () => {
    const root = repo({ 'apps/web/locales/en.json': '{"a":"A"}' })
    const sha = git(root, 'rev-parse', 'HEAD').trim()

    const source = await commitFileSource(join(root, 'apps/web'), sha, [
      'locales/{locale}.json'
    ])
    expect(await source.glob(['locales/*.json'])).toEqual(['locales/en.json'])
    expect(await source.read('locales/en.json')).toBe('{"a":"A"}')
  })
})

describe('stagedFileSource', () => {
  it('reads what the next commit holds, not unstaged edits', async () => {
    const root = repo({
      'locales/en.json': '{"a":"A"}',
      'locales/ar.json': '{"a":"أ"}'
    })
    write(root, {
      'locales/en.json': '{"a":"A","b":"B"}',
      'locales/ar.json': '{"a":"أ","b":"ب"}',
      'locales/fr.json': '{"a":"A"}'
    })
    git(root, 'add', 'locales/en.json', 'locales/fr.json')

    const source = await stagedFileSource(root, ['locales/{locale}.json'])
    expect((await source.glob(['locales/*.json'])).sort()).toEqual([
      'locales/ar.json',
      'locales/en.json',
      'locales/fr.json'
    ])
    expect(await source.read('locales/en.json')).toBe('{"a":"A","b":"B"}')
    expect(await source.read('locales/ar.json')).toBe('{"a":"أ"}')
  })
})
