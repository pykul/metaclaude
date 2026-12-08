import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { HOME_FOLDER, HOME_VARIABLE } from './names.ts'

export type Env = Record<string, string | undefined>

/** The user's home folder. `HOME` wins, so a test can point it somewhere else. */
export function userHome(env: Env = process.env): string {
  return env.HOME || homedir()
}

/** mclaude's own folder: `~/.mclaude`, or wherever `MCLAUDE_HOME` points. */
export function mclaudeHome(env: Env = process.env): string {
  const moved = env[HOME_VARIABLE]
  if (moved) return resolve(expandTilde(moved, env))
  return join(userHome(env), HOME_FOLDER)
}

/** Turns a leading `~` into the home folder. The shell usually does this first. */
export function expandTilde(path: string, env: Env = process.env): string {
  if (path === '~') return userHome(env)
  if (path.startsWith('~/')) return join(userHome(env), path.slice(2))
  return path
}

/** An absolute path for something the user typed. */
export function absolutePath(path: string, env: Env = process.env, cwd = process.cwd()): string {
  return resolve(cwd, expandTilde(path, env))
}

/** Shows a path under the home folder as `~/...`, for lists. */
export function tildePath(path: string, env: Env = process.env): string {
  const home = userHome(env)
  if (path === home) return '~'
  return isInside(path, home) ? `~${sep}${relative(home, path)}` : path
}

/** True when `path` is `folder` or sits below it. Both must be absolute. */
export function isInside(path: string, folder: string): boolean {
  const rel = relative(folder, path)
  if (rel === '') return true
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/**
 * One spelling for a folder, for comparing two of them. Symbolic links are
 * followed as far as the path exists, so a folder that is not there yet is
 * still resolved through its parents. On macOS, where the usual disk ignores
 * case, the result is lower-cased. Use it to compare, never to open a file.
 */
export function folderKey(path: string): string {
  const key = realPathOfExistingPart(resolve(path))
  return process.platform === 'darwin' ? key.toLowerCase() : key
}

function realPathOfExistingPart(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    if (parent === path) return path
    return join(realPathOfExistingPart(parent), basename(path))
  }
}

/** The config folder Claude Code uses when nothing tells it otherwise. */
export function defaultConfigDir(env: Env = process.env): string {
  return join(userHome(env), '.claude')
}

/**
 * True for the default config folder. Claude Code treats it differently when
 * it is named: with `CLAUDE_CONFIG_DIR=~/.claude` it keeps its state file at
 * `~/.claude/.claude.json`, and without the variable at `~/.claude.json`,
 * which it then no longer reads (observed on v2.1.337). The state file holds
 * the answers to the first-run questions, the trusted folders and the MCP
 * servers a user added. So the default folder is used by leaving the variable
 * out, which is exactly what plain `claude` does.
 */
export function isDefaultConfigDir(folder: string, env: Env = process.env): boolean {
  return folderKey(folder) === folderKey(defaultConfigDir(env))
}

/** How to start Claude Code in a config folder without mclaude. */
export function plainCommand(folder: string, env: Env = process.env): string {
  return isDefaultConfigDir(folder, env) ? 'claude' : `CLAUDE_CONFIG_DIR=${folder} claude`
}
