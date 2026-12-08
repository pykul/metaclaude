// How mclaude starts itself again: for its screen, and for the plugin's hook
// and mod, which call back into this program.

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The arguments that start this program: the binary itself, or `bun <script>` in development. */
export function selfCommand(): string[] {
  const script = process.argv[1]
  const compiled = script === undefined || script.startsWith('/$bunfs/')
  return compiled ? [process.execPath] : [process.execPath, script]
}

/** The variable that tells the plugin where mclaude is. */
export const BIN_VARIABLE = 'MCLAUDE_BIN'

/** The variable that names the launch a session belongs to. */
export const LAUNCH_VARIABLE = 'MCLAUDE_LAUNCH'

/**
 * Writes a small script that runs this program, and returns its path. The
 * plugin's hook and mod start mclaude through it, so they need no `PATH`
 * entry and reach the same build that started the session.
 */
export function writeShim(home: string): string {
  const folder = join(home, 'bin')
  const path = join(folder, 'mclaude')
  const command = selfCommand().map(shellQuote).join(' ')
  const text = `#!/bin/sh\n# Written by mclaude. It starts the mclaude that launched the session.\nexec ${command} "$@"\n`
  try {
    if (readFileSync(path, 'utf8') === text) return path
  } catch {
    // Not written yet.
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  writeFileSync(path, text, { mode: 0o700 })
  chmodSync(path, 0o700)
  return path
}

function shellQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`
}
