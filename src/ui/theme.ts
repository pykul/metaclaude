// Colors and marks for mclaude's own screens. They are the ones Claude Code
// v2.1.337 draws its dialogs with, read from its terminal output, so the two
// look alike. Check them against a new Claude Code when its look changes.

import type { Env } from '../paths.ts'

export interface Palette {
  /** Claude Code's orange. */
  accent: string
  /** Secondary text: descriptions, hints, numbers. */
  dim: string
  /** The row the cursor is on. */
  focus: string
  /** The current choice. */
  success: string
  warning: string
  error: string
}

const DARK: Palette = {
  accent: 'rgb(215,119,87)',
  dim: 'rgb(153,153,153)',
  focus: 'rgb(177,185,249)',
  success: 'rgb(78,186,101)',
  warning: 'rgb(255,193,7)',
  error: 'rgb(255,107,128)',
}

const LIGHT: Palette = {
  accent: 'rgb(215,119,87)',
  dim: 'rgb(102,102,102)',
  focus: 'rgb(87,105,247)',
  success: 'rgb(44,122,57)',
  warning: 'rgb(150,108,30)',
  error: 'rgb(171,43,63)',
}

/**
 * The dark palette, unless the terminal says its background is light.
 * `MCLAUDE_THEME=light` or `dark` settles it by hand. Terminals that set
 * `COLORFGBG` give "foreground;background" as color numbers, and 7 or 15 is white.
 */
export function pickPalette(env: Env): Palette {
  const wanted = env.MCLAUDE_THEME
  if (wanted === 'light') return LIGHT
  if (wanted === 'dark') return DARK
  const background = env.COLORFGBG?.split(';').pop()
  return background === '7' || background === '15' ? LIGHT : DARK
}

export const MARK = {
  pointer: '❯',
  current: '✔',
  rule: '▔',
  logo: '✻',
  warning: '⚠',
  more: { up: '↑', down: '↓' },
  checked: '[✔]',
  unchecked: '[ ]',
} as const
