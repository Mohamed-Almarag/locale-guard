import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { styleText } from 'node:util'
import { runCli } from './run.js'
import { type SelectRequest, selectInTerminal } from './select.js'

// cli/dist/cli.js sits next to cli/package.json
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version: string }

// One reader per question: left open while git runs, a Windows terminal
// loses the next answers and waits for Enter before exiting
async function ask(question: string): Promise<string> {
  const lines = createInterface({
    input: process.stdin,
    output: process.stdout
  })
  // Nothing is written before the last answer, so stopping is safe
  lines.on('SIGINT', () => {
    process.stdout.write('\n')
    process.exit(130)
  })
  try {
    return await lines.question(question)
  } finally {
    lines.close()
  }
}

// Plain when the output is not a terminal, or NO_COLOR is set
const style = (format: string | string[], text: string): string =>
  styleText(format as Parameters<typeof styleText>[0], text)

const select = (request: SelectRequest): Promise<number[]> =>
  selectInTerminal(request, style)

process.exitCode = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  version,
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) =>
    process.stderr.write(
      `${styleText('red', text, { stream: process.stderr })}\n`
    ),
  style,
  ...(process.stdin.isTTY && process.stdout.isTTY ? { ask, select } : {})
})
