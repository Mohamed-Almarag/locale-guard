import { emitKeypressEvents } from 'node:readline'
import { stripVTControlCharacters } from 'node:util'
import type { Style } from '../reporters/terminal.js'

const PAGE = 10
const MAX_NAMED = 3

export interface SelectRequest {
  question: string
  options: string[]
  // Where the cursor starts
  start?: number
  // Several picks: lines before `checkable` take Space, the rest answer on Enter
  several?: {
    checkable: number
    checked: number[]
    // What `a` checks
    all: number[]
    // Names for the answered line
    labels: string[]
  }
}

export interface Key {
  name?: string
  ctrl?: boolean
}

export type Pressed = 'answered' | 'cancelled' | undefined

// One list question, moved by keys and drawn as lines
export class Selection {
  result: number[] = []
  private cursor: number
  private top = 0
  private readonly checked: Set<number>
  private empty = false

  constructor(private readonly request: SelectRequest) {
    this.cursor = request.start ?? 0
    this.checked = new Set(request.several?.checked ?? [])
    this.scroll()
  }

  press(key: Key): Pressed {
    const { options, several } = this.request
    if (key.ctrl && key.name === 'c') return 'cancelled'
    this.empty = false
    if (key.name === 'up' || key.name === 'down') {
      const step = key.name === 'up' ? -1 : 1
      this.cursor = (this.cursor + step + options.length) % options.length
      this.scroll()
    } else if (several && key.name === 'space') {
      if (this.cursor < several.checkable) this.toggle(this.cursor)
    } else if (several && key.name === 'a' && !key.ctrl) {
      const every = several.all.every((i) => this.checked.has(i))
      this.checked.clear()
      if (!every) several.all.forEach((i) => this.checked.add(i))
    } else if (key.name === 'return' || key.name === 'enter') {
      if (!several || this.cursor >= several.checkable) {
        this.result = [this.cursor]
        return 'answered'
      }
      if (this.checked.size === 0) {
        this.empty = true
        return undefined
      }
      this.result = [...this.checked].sort((a, b) => a - b)
      return 'answered'
    }
    return undefined
  }

  lines(style: Style): string[] {
    const { question, options, several } = this.request
    const hint = several
      ? '(↑↓ to move, Space to pick, a for all, Enter to confirm)'
      : '(↑↓ to move, Enter to confirm)'
    const shown = options.slice(this.top, this.top + PAGE).map((option, n) => {
      const i = this.top + n
      const mark = !several
        ? ''
        : i >= several.checkable
          ? '  '
          : this.checked.has(i)
            ? '◉ '
            : '◯ '
      const line = `${i === this.cursor ? '❯' : ' '} ${mark}${option}`
      return i === this.cursor ? style('cyan', line) : line
    })
    const hidden = options.length - shown.length
    return [
      `? ${question} ${style('dim', hint)}`,
      ...shown,
      ...(hidden > 0 ? [style('dim', `… ${hidden} more`)] : []),
      ...(this.empty
        ? [style('red', 'Pick at least one place with Space.')]
        : [])
    ]
  }

  // The line left once answered
  answered(style: Style): string {
    const { question, options, several } = this.request
    const [first = 0] = this.result
    const answer =
      !several || first >= several.checkable
        ? options[first]
        : this.result.length > MAX_NAMED
          ? `${this.result.length} places`
          : this.result.map((i) => several.labels[i]).join(', ')
    return `${style('green', '✓')} ${question} ${answer}`
  }

  private toggle(i: number): void {
    if (!this.checked.delete(i)) this.checked.add(i)
  }

  // Keeps the cursor inside the shown lines
  private scroll(): void {
    if (this.cursor < this.top) this.top = this.cursor
    if (this.cursor >= this.top + PAGE) this.top = this.cursor - PAGE + 1
  }
}

// Draws the list in place until Enter; Ctrl+C stops, and nothing is written yet
export function selectInTerminal(
  request: SelectRequest,
  style: Style
): Promise<number[]> {
  const { stdin, stdout } = process
  const selection = new Selection(request)
  let shown: string[] = []
  const draw = (lines: string[]): void => {
    // Counted with the width now, as the terminal may have been resized
    const width = stdout.columns || 80
    const rows = shown.reduce(
      (sum, line) =>
        sum +
        Math.max(1, Math.ceil(stripVTControlCharacters(line).length / width)),
      0
    )
    const up = rows > 0 ? `\x1b[${rows}A` : ''
    stdout.write(`${up}\r\x1b[J${lines.join('\n')}\n`)
    shown = lines
  }

  return new Promise((resolve) => {
    emitKeypressEvents(stdin)
    stdin.setRawMode(true)
    stdin.resume()
    stdout.write('\x1b[?25l')
    draw(selection.lines(style))
    const onKey = (_: string, key: Key | undefined): void => {
      if (!key) return
      const pressed = selection.press(key)
      if (pressed === undefined) {
        draw(selection.lines(style))
        return
      }
      stdin.off('keypress', onKey)
      stdin.setRawMode(false)
      stdin.pause()
      stdout.write('\x1b[?25h')
      if (pressed === 'cancelled') {
        stdout.write('\n')
        process.exit(130)
      }
      draw([selection.answered(style)])
      resolve(selection.result)
    }
    stdin.on('keypress', onKey)
  })
}
