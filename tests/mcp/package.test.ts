import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) =>
  JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>

describe('mcp/package.json', () => {
  it('publishes the bundle only, without dependencies', () => {
    const mcp = read('mcp/package.json')
    expect(mcp.name).toBe('locale-guard-cli-mcp')
    // The MCP Registry checks it against the name the server is listed under
    expect(mcp.mcpName).toBe('io.github.Mohamed-Almarag/locale-guard')
    expect(mcp.files).toEqual(['dist'])
    expect(mcp.bin).toEqual({ 'locale-guard-cli-mcp': 'dist/index.js' })
    expect(mcp.dependencies).toBeUndefined()
  })

  it('needs the same Node as the CLI', () => {
    expect(read('mcp/package.json').engines).toEqual(
      read('cli/package.json').engines
    )
  })
})
