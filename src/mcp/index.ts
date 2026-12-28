import { readFileSync } from 'node:fs'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createServer, projectFolder } from './server.js'

// mcp/dist/index.js sits next to mcp/package.json
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version: string }

await createServer(version, projectFolder(process.env, process.cwd())).connect(
  new StdioServerTransport()
)
