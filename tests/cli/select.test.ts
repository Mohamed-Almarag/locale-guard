import { describe, expect, it } from 'vitest'
import { type SelectRequest, Selection } from '../../src/cli/select.js'

const plain = (_: unknown, text: string) => text
const tagged = (format: string | string[], text: string) =>
  `<${String(format)}>${text}</${String(format)}>`

function press(selection: Selection, ...names: string[]) {
  return names.map((name) => selection.press({ name }))
}

const places = (count: number, combined = 0): SelectRequest => {
  const patterns = Array.from(
    { length: count },
    (_, i) => `p${i + 1}/{locale}.json`
  )
  return {
    question: 'Which places should be checked?',
    options: [...patterns, 'Another path, typed in'],
    several: {
      checkable: count,
      checked: [0],
      all: patterns.slice(0, count - combined).map((_, i) => i),
      labels: patterns
    }
  }
}

describe('Selection', () => {
  it('moves with the arrows, past either end, and answers on Enter', () => {
    const selection = new Selection({
      question: 'Which one?',
      options: ['a', 'b', 'c']
    })
    expect(selection.lines(plain)).toEqual([
      '? Which one? (↑↓ to move, Enter to confirm)',
      '❯ a',
      '  b',
      '  c'
    ])
    press(selection, 'up')
    expect(selection.lines(plain)[3]).toBe('❯ c')
    press(selection, 'down', 'down')
    expect(selection.lines(plain)[2]).toBe('❯ b')
    expect(press(selection, 'return')).toEqual(['answered'])
    expect(selection.result).toEqual([1])
    expect(selection.answered(plain)).toBe('✓ Which one? b')
  })

  it('starts on the suggested line', () => {
    const selection = new Selection({
      question: 'Which locale?',
      options: ['ar', 'en'],
      start: 1
    })
    press(selection, 'return')
    expect(selection.result).toEqual([1])
  })

  it('ignores other keys, and stops on Ctrl+C', () => {
    const selection = new Selection({ question: 'Which one?', options: ['a'] })
    expect(press(selection, 'escape', 'x', 'space', 'a')).toEqual([
      undefined,
      undefined,
      undefined,
      undefined
    ])
    expect(selection.press({ name: 'c', ctrl: true })).toBe('cancelled')
  })

  it('colors the cursor line, the hint and the answered mark', () => {
    const selection = new Selection({
      question: 'Which one?',
      options: ['a', 'b']
    })
    expect(selection.lines(tagged)).toEqual([
      '? Which one? <dim>(↑↓ to move, Enter to confirm)</dim>',
      '<cyan>❯ a</cyan>',
      '  b'
    ])
    press(selection, 'return')
    expect(selection.answered(tagged)).toBe('<green>✓</green> Which one? a')
  })

  it('shows 10 lines and counts the hidden ones', () => {
    const selection = new Selection({
      question: 'Which one?',
      options: Array.from({ length: 12 }, (_, i) => `o${i + 1}`)
    })
    expect(selection.lines(plain).slice(-2)).toEqual(['  o10', '… 2 more'])
    press(selection, 'up')
    const lines = selection.lines(plain)
    expect(lines[1]).toBe('  o3')
    expect(lines.slice(-2)).toEqual(['❯ o12', '… 2 more'])
    press(selection, 'down')
    expect(selection.lines(plain)[1]).toBe('❯ o1')
  })

  it('picks with Space, and asks for one at least', () => {
    const selection = new Selection(places(2))
    expect(selection.lines(plain)).toEqual([
      '? Which places should be checked? (↑↓ to move, Space to pick, a for all, Enter to confirm)',
      '❯ ◉ p1/{locale}.json',
      '  ◯ p2/{locale}.json',
      '    Another path, typed in'
    ])
    expect(press(selection, 'space', 'return')).toEqual([undefined, undefined])
    expect(selection.lines(plain).at(-1)).toBe(
      'Pick at least one place with Space.'
    )
    press(selection, 'down')
    expect(selection.lines(plain).at(-1)).toBe('    Another path, typed in')
    press(selection, 'space', 'up', 'space', 'return')
    expect(selection.result).toEqual([0, 1])
    expect(selection.answered(plain)).toBe(
      '✓ Which places should be checked? p1/{locale}.json, p2/{locale}.json'
    )
  })

  it('takes the typed path on its line, even with places picked', () => {
    const selection = new Selection(places(2))
    press(selection, 'down', 'down', 'space', 'return')
    expect(selection.result).toEqual([2])
    expect(selection.answered(plain)).toBe(
      '✓ Which places should be checked? Another path, typed in'
    )
  })

  it('checks every separate place with a, and none when pressed again', () => {
    const selection = new Selection(places(3, 1))
    press(selection, 'down', 'down', 'space', 'a')
    expect(selection.lines(plain).slice(1, 4)).toEqual([
      '  ◉ p1/{locale}.json',
      '  ◉ p2/{locale}.json',
      '❯ ◯ p3/{locale}.json'
    ])
    press(selection, 'a')
    expect(selection.lines(plain).slice(1, 4)).toEqual([
      '  ◯ p1/{locale}.json',
      '  ◯ p2/{locale}.json',
      '❯ ◯ p3/{locale}.json'
    ])
  })

  it('counts the places once there are more than 3', () => {
    const selection = new Selection(places(4))
    press(selection, 'a', 'return')
    expect(selection.answered(plain)).toBe(
      '✓ Which places should be checked? 4 places'
    )
  })
})
