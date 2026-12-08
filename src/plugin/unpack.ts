// The mclaude plugin on disk.
//
// The plugin's files travel inside the binary. Before a launch they are
// written to `<mclaude folder>/plugin/`, which is passed to `claude` with
// `--plugin-dir`. Claude Code writes type declarations into that folder when
// it loads the mod, so the folder must be writable, and those files are left
// alone here. A file that an earlier build wrote and this build does not have
// is removed: an agent whose name changed between builds would otherwise be
// offered twice.

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PLUGIN_FILES } from './embedded.ts'

export const PLUGIN_NAME = 'mclaude'

/** The folder Claude Code keeps for a plugin loaded with `--plugin-dir`, inside an instance. */
export const PLUGIN_DATA_FOLDER = `${PLUGIN_NAME}-inline`

const MARKER = '.mclaude-plugin'

export function pluginFolder(home: string): string {
  return join(home, 'plugin')
}

/** Writes the plugin when it is missing or differs from the one in this binary. Returns its folder. */
export function unpackPlugin(home: string): string {
  const folder = pluginFolder(home)
  const wanted = fingerprint()
  try {
    if (readFileSync(join(folder, MARKER), 'utf8') === wanted) return folder
  } catch {
    // Not unpacked yet.
  }
  for (const [name, text] of Object.entries(PLUGIN_FILES)) {
    const path = join(folder, name)
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, text, { mode: 0o600 })
  }
  removeOldFiles(folder)
  writeFileSync(join(folder, MARKER), wanted, { mode: 0o600 })
  return folder
}

/**
 * Removes what an earlier build put into the plugin's own folders and this
 * one does not have. `.claude-plugin/` and the top of the folder are not
 * looked at: Claude Code keeps its type declarations and a `tsconfig.json` there.
 */
function removeOldFiles(folder: string): void {
  const own = new Set(
    Object.keys(PLUGIN_FILES)
      .filter((name) => name.includes('/'))
      .map((name) => name.split('/')[0] as string)
      .filter((top) => top !== '.claude-plugin'),
  )
  const walk = (relative: string) => {
    let entries: { name: string; isDirectory: () => boolean }[]
    try {
      entries = readdirSync(join(folder, relative), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const name = `${relative}/${entry.name}`
      if (entry.isDirectory()) walk(name)
      else if (!(name in PLUGIN_FILES)) rmSync(join(folder, name), { force: true })
    }
  }
  for (const top of own) walk(top)
}

function fingerprint(): string {
  const hash = createHash('sha256')
  for (const [name, text] of Object.entries(PLUGIN_FILES)) hash.update(`${name}\0${text}\0`)
  return hash.digest('hex')
}
