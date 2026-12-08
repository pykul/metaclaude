// A screen takes the whole terminal window, as Claude Code does, and gives it
// back when it closes.
//
// It is drawn on the terminal's alternate screen: the one editors and pagers
// use. What the shell showed before is not scrolled away or drawn over. It is
// back when the screen closes. When the screen closes because a
// session starts, the window is cleared instead, which is what Claude Code
// does a moment later anyway: so the old contents do not flash by in between.

import { writeSync } from 'node:fs'

/** Switch to the alternate screen, with the cursor at its top. */
const ENTER = '\u001B[?1049h\u001B[H'
/** Back to what the terminal showed before. */
const LEAVE = '\u001B[?1049l'
/** Empty the window and put the cursor at its top. The scrollback is left alone. */
const CLEAR = '\u001B[2J\u001B[H'

/** Where a screen is drawn. Tests pass their own. */
export interface Terminal {
  isTTY: boolean
  /** Writes at once. It must not be overtaken by anything written before it. */
  write: (text: string) => void
  /** Resolves when everything written so far has reached the terminal. */
  settle: () => Promise<void>
}

export interface TakenWindow {
  /**
   * Gives the window back. With `clear`, it is left empty for the program
   * that starts next. Safe to call twice.
   */
  leave: (options?: { clear?: boolean }) => Promise<void>
}

const SIGNALS = { SIGTERM: 15, SIGHUP: 1 } as const

function processTerminal(): Terminal {
  return {
    isTTY: Boolean(process.stdout.isTTY),
    write: (text) => {
      try {
        writeSync(1, text)
      } catch {
        // The terminal is gone. There is nothing left to restore.
      }
    },
    // The screen library writes through the stream, so wait for the stream first.
    settle: () => new Promise((done) => process.stdout.write('', () => done())),
  }
}

/** Takes the window for one screen. Without a terminal it does nothing. */
export function takeWindow(terminal: Terminal = processTerminal()): TakenWindow {
  if (!terminal.isTTY) return { leave: async () => {} }
  let taken = true
  const giveBack = () => {
    if (!taken) return
    taken = false
    terminal.write(LEAVE)
  }
  terminal.write(ENTER)
  // However the process ends, the terminal must not be left on the other screen.
  process.once('exit', giveBack)
  for (const [signal, number] of Object.entries(SIGNALS)) {
    process.once(signal, () => {
      giveBack()
      process.exit(128 + number)
    })
  }
  return {
    leave: async (options = {}) => {
      if (!taken) return
      await terminal.settle()
      giveBack()
      if (options.clear) terminal.write(CLEAR)
    },
  }
}
