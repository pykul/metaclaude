import { describe, expect, test } from 'bun:test'
import { type Terminal, takeWindow } from '../src/ui/window.ts'

const ENTER = '\u001B[?1049h\u001B[H'
const LEAVE = '\u001B[?1049l'
const CLEAR = '\u001B[2J\u001B[H'

/** A terminal that keeps what was written to it, in order. */
function recorded(isTTY = true) {
  const written: string[] = []
  const terminal: Terminal = {
    isTTY,
    write: (text) => written.push(text),
    settle: async () => {
      written.push('(settled)')
    },
  }
  return { terminal, written }
}

describe('a screen takes the whole window', () => {
  test('it moves to the alternate screen, and gives the terminal back as it was', async () => {
    const { terminal, written } = recorded()
    const window = takeWindow(terminal)
    expect(written).toEqual([ENTER])
    await window.leave()
    // What the screen itself wrote has reached the terminal before the window is given back.
    expect(written).toEqual([ENTER, '(settled)', LEAVE])
  })

  test('when Claude Code starts next, the window is left empty for it', async () => {
    const { terminal, written } = recorded()
    await takeWindow(terminal).leave({ clear: true })
    expect(written).toEqual([ENTER, '(settled)', LEAVE, CLEAR])
    // The scrollback is never erased.
    expect(written.join('')).not.toContain('\u001B[3J')
  })

  test('giving it back twice does it once', async () => {
    const { terminal, written } = recorded()
    const window = takeWindow(terminal)
    await window.leave()
    await window.leave({ clear: true })
    expect(written.filter((text) => text === LEAVE)).toHaveLength(1)
    expect(written).not.toContain(CLEAR)
  })

  test('without a terminal nothing is written', async () => {
    const { terminal, written } = recorded(false)
    await takeWindow(terminal).leave({ clear: true })
    expect(written).toEqual([])
  })
})
