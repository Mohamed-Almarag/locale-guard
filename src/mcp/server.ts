import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { checkTranslations, suggestValues, ToolError } from './tools.js'

const path = z
  .string()
  .optional()
  .describe(
    'Project folder, where .localeguard.yml is. Defaults to the project folder that Claude Code gives (CLAUDE_PROJECT_DIR), else the folder the server runs in.'
  )

const settings = z
  .union([z.record(z.string(), z.unknown()), z.string()])
  .optional()
  .describe(
    'Only when the project has no .localeguard.yml: the same settings as that file, e.g. {"files": "locales/{locale}.json", "format": "vue-i18n", "base-locale": "en"}. If a GitHub workflow uses mohamed-almarag/locale-guard, send every setting under its with: as it is. Nothing is written.'
  )

const issue = z.object({
  severity: z.enum(['error', 'warning']),
  locale: z.string(),
  check: z.string(),
  file: z.string(),
  line: z.number().optional(),
  key: z.string(),
  message: z.string(),
  hint: z.string().optional(),
  baseValue: z.string().optional(),
  isNew: z.boolean()
})

// Claude Code names the project, which a plugin's server may not start in
export function projectFolder(env: NodeJS.ProcessEnv, cwd: string): string {
  return env.CLAUDE_PROJECT_DIR || cwd
}

// Read-only tools: nothing is written, so the agent can call them any time
const annotations = { readOnlyHint: true, openWorldHint: false }

export function createServer(version: string, cwd: string): McpServer {
  const server = new McpServer({ name: 'locale-guard', version })

  server.registerTool(
    'check_translations',
    {
      description:
        "Check the project's translation files for missing keys, broken placeholders and untranslated text. Run it after you change a translation file. By default it lists only the issues added since the last commit. It only reads: no file is written.",
      inputSchema: {
        path,
        all: z
          .boolean()
          .optional()
          .describe('List every issue, not only the new ones.'),
        base: z
          .string()
          .optional()
          .describe(
            'Compare with this branch instead of the last commit, as a pull request does.'
          ),
        settings
      },
      outputSchema: {
        failed: z.boolean(),
        errors: z.number(),
        warnings: z.number(),
        total: z.number(),
        existingNotShown: z.number(),
        notes: z.array(z.string()),
        issues: z.array(issue)
      },
      annotations
    },
    (input) => respond(() => checkTranslations(cwd, input))
  )

  server.registerTool(
    'suggest_ignore_values',
    {
      description:
        'List the values left the same as the base locale, such as brand names, to add under ignore-values in .localeguard.yml. It only reads: the file is not changed.',
      inputSchema: { path, settings },
      outputSchema: {
        notes: z.array(z.string()),
        text: z.string(),
        warnings: z.number(),
        values: z.number(),
        brands: z.number(),
        needsTranslation: z.number(),
        sentences: z.number()
      },
      annotations
    },
    (input) => respond(() => suggestValues(cwd, input))
  )

  return server
}

// The JSON goes in the text too, for clients that do not read structured content
async function respond(run: () => Promise<object>): Promise<CallToolResult> {
  try {
    const result = await run()
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result as Record<string, unknown>
    }
  } catch (error) {
    if (!(error instanceof ToolError)) throw error
    return { content: [{ type: 'text', text: error.message }], isError: true }
  }
}
