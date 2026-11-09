import { readFileSync } from 'node:fs'
import { type Interface, createInterface } from 'node:readline/promises'
import { styleText } from 'node:util'
import { runCli } from './run.js'

// cli/dist/cli.js sits next to cli/package.json
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version: string }

let lines: Interface | undefined

// Opened on the first question, so a check never waits on the input
function ask(question: string): Promise<string> {
  if (!lines) {
    lines = createInterface({ input: process.stdin, output: process.stdout })
    // Nothing is written before the last answer, so stopping is safe
    lines.on('SIGINT', () => {
      process.stdout.write('\n')
      process.exit(130)
    })
  }
  return lines.question(question)
}

process.exitCode = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  version,
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) =>
    process.stderr.write(
      `${styleText('red', text, { stream: process.stderr })}\n`
    ),
  // Plain when the output is not a terminal, or NO_COLOR is set
  style: (format, text) =>
    styleText(format as Parameters<typeof styleText>[0], text),
  ask: process.stdin.isTTY && process.stdout.isTTY ? ask : undefined
})
lines?.close()
