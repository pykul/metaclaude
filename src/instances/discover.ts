// Finding the Claude Code config folders a person already uses.
//
// Three places are looked at: the default folder and its `~/.claude-*`
// siblings, shell profiles that set `CLAUDE_CONFIG_DIR` (usually inside an
// alias), and the `env` block of the default folder's settings file. Nothing
// found here is used until the person confirms it.
//
// A credential written inline in a shell profile is never kept. Only the
// variable's name is, so the instance can take it from the shell at launch.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isClaudeVariable } from '../claude.ts'
import { CONFIG_DIR_VARIABLE, NEW_INSTANCE_FOLDER_PREFIX } from '../names.ts'
import { type Env, expandTilde, folderKey, tildePath, userHome } from '../paths.ts'
import { checkInstanceName, type Instance } from './config.ts'
import { flagHoldsSecret, looksSecret } from './secrets.ts'

export interface Candidate {
  /** A suggested name: valid, and not taken by an instance or another candidate. */
  name: string
  configDir: string
  /** Where it was found, in words. */
  source: string
  env: Record<string, string>
  passEnv: string[]
  defaultFlags: string[]
  /** Variables whose value sat in a shell profile and looked like a credential. Not copied. */
  inlineSecrets: string[]
}

/** Shell files that may set up an instance, relative to the home folder. */
const PROFILES = [
  '.zshrc',
  '.zshenv',
  '.zprofile',
  '.zsh_aliases',
  '.bashrc',
  '.bash_profile',
  '.bash_aliases',
  '.profile',
  '.aliases',
  '.config/fish/config.fish',
]

const DEFAULT_FOLDER = '.claude'

/** Finds config folders that are not instances yet. The default folder comes first. */
export function discoverInstances(env: Env, known: readonly Instance[]): Candidate[] {
  const home = userHome(env)
  const found = new Map<string, Found>()
  const add = (item: Found) => {
    const key = folderKey(item.configDir)
    const earlier = found.get(key)
    // A shell profile says more than a folder listing: a name, variables, flags.
    if (!earlier || (item.detail && !earlier.detail)) found.set(key, item)
  }

  const defaultFolder = join(home, DEFAULT_FOLDER)
  if (isFolder(defaultFolder)) add({ configDir: defaultFolder, source: 'the default folder' })

  for (const name of listing(home)) {
    if (!name.startsWith(NEW_INSTANCE_FOLDER_PREFIX)) continue
    const folder = join(home, name)
    if (looksLikeConfigFolder(folder)) add({ configDir: folder, source: 'a folder in your home' })
  }

  for (const profile of PROFILES) {
    const path = join(home, profile)
    for (const item of readProfile(path, env)) add(item)
  }

  const moved = configDirFromSettings(join(defaultFolder, 'settings.json'), env)
  if (moved) add({ configDir: moved, source: `${tildePath(defaultFolder, env)}/settings.json` })

  const taken = new Set(known.map((instance) => instance.name))
  const knownFolders = new Set(known.map((instance) => folderKey(instance.configDir)))
  const candidates: Candidate[] = []
  const ordered = [...found.entries()].sort(
    ([, a], [, b]) =>
      Number(b.configDir === defaultFolder) - Number(a.configDir === defaultFolder) ||
      a.configDir.localeCompare(b.configDir),
  )
  for (const [key, item] of ordered) {
    if (knownFolders.has(key)) continue
    const name = freeName(item.detail?.name ?? nameFromFolder(item.configDir), taken)
    taken.add(name)
    candidates.push({
      name,
      configDir: item.configDir,
      source: item.source,
      env: item.detail?.env ?? {},
      passEnv: item.detail?.passEnv ?? [],
      defaultFlags: item.detail?.defaultFlags ?? [],
      inlineSecrets: item.detail?.inlineSecrets ?? [],
    })
  }
  return candidates
}

interface Found {
  configDir: string
  source: string
  detail?: {
    name?: string
    env: Record<string, string>
    passEnv: string[]
    defaultFlags: string[]
    inlineSecrets: string[]
  }
}

const VALUE = `("([^"]*)"|'([^']*)'|([^\\s'";&|)]+))`
const CONFIG_DIR_ASSIGNMENT = new RegExp(`${CONFIG_DIR_VARIABLE}=${VALUE}`)
const FISH_SET = new RegExp(`\\bset\\s+(?:-\\w+\\s+)*${CONFIG_DIR_VARIABLE}\\s+${VALUE}`)
const ASSIGNMENT = new RegExp(`\\b([A-Za-z_][A-Za-z0-9_]*)=${VALUE}`, 'g')
const ALIAS_NAME = /^\s*alias\s+(?:-\w+\s+)*([\w.-]+)[=\s]/
const FUNCTION_NAME = /^\s*(?:function\s+)?([\w.-]+)\s*\(\)/
/** Variables of cloud providers that an instance may carry besides Claude Code's own. */
const PROVIDER_VARIABLE = /^(AWS|GOOGLE|GCLOUD|CLOUD_ML|VERTEX|AZURE)_/

/** Reads one shell profile and returns an entry for every line that sets the config folder. */
export function readProfile(path: string, env: Env): Found[] {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  const shown = tildePath(path, env)
  const items: Found[] = []
  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('#') || !line.includes(CONFIG_DIR_VARIABLE)) continue
    const match = CONFIG_DIR_ASSIGNMENT.exec(line) ?? FISH_SET.exec(line)
    if (!match) continue
    const configDir = expandShell(assignedValue(match, 1), env)
    if (configDir === null || !isAbsolute(configDir)) continue

    const alias = ALIAS_NAME.exec(line)?.[1] ?? FUNCTION_NAME.exec(line)?.[1]
    const detail = {
      env: {} as Record<string, string>,
      passEnv: [] as string[],
      defaultFlags: flagsAfterClaude(line),
      inlineSecrets: [] as string[],
      ...(alias ? { name: cleanName(alias) } : {}),
    }
    // Inside an alias the variables sit in its quoted body, so look there.
    for (const assignment of aliasBody(line).matchAll(ASSIGNMENT)) {
      const name = assignment[1] as string
      if (name === CONFIG_DIR_VARIABLE || name === alias) continue
      if (!isClaudeVariable(name) && !PROVIDER_VARIABLE.test(name)) continue
      const raw = assignedValue(assignment, 2)
      const value = expandShell(raw, env)
      if (value === null || looksSecret(name, value)) {
        // A credential, or a value that only the shell can work out. Keep the name only.
        detail.passEnv.push(name)
        if (value !== null) detail.inlineSecrets.push(name)
      } else {
        detail.env[name] = value
      }
    }
    items.push({
      configDir,
      source: alias ? `alias ${alias} in ${shown}` : shown,
      detail,
    })
  }
  return items
}

const ALIAS_BODY = /^\s*alias\s+(?:-\w+\s+)*[\w.-]+[=\s]\s*(['"])(.*)\1\s*$/

/** What an alias runs, without the quotes around it. Any other line is returned as it is. */
function aliasBody(line: string): string {
  return ALIAS_BODY.exec(line)?.[2] ?? line
}

/** The value of an assignment: double-quoted, single-quoted or bare. */
function assignedValue(match: RegExpMatchArray, first: number): string {
  return match[first + 1] ?? match[first + 2] ?? match[first + 3] ?? ''
}

/** Resolves `~`, `$HOME` and `${HOME}`. Null when another variable or a command is involved. */
function expandShell(value: string, env: Env): string | null {
  const home = userHome(env)
  const expanded = expandTilde(value, env).replace(/\$\{HOME\}|\$HOME\b/g, home)
  return /[$`]/.test(expanded) ? null : expanded
}

/**
 * The flags an alias passes to `claude`, when they are plain words. Anything
 * with quotes, variables or shell operators is left alone: guessing at shell
 * syntax would put a wrong flag on every launch.
 */
function flagsAfterClaude(line: string): string[] {
  const match = /\bclaude\s+(-[^'"]*)['"]?\s*;?\s*\}?\s*$/.exec(line)
  if (!match) return []
  const words = (match[1] as string).trim().split(/\s+/).filter(Boolean)
  if (words.some((word) => /[$`;|&(){}<>\\]/.test(word))) return []
  return words.some(flagHoldsSecret) ? [] : words
}

function configDirFromSettings(path: string, env: Env): string | null {
  try {
    const settings: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (typeof settings !== 'object' || settings === null) return null
    const block = (settings as { env?: unknown }).env
    if (typeof block !== 'object' || block === null) return null
    const value = (block as Record<string, unknown>)[CONFIG_DIR_VARIABLE]
    if (typeof value !== 'string') return null
    const folder = expandTilde(value, env)
    return isAbsolute(folder) ? folder : null
  } catch {
    return null
  }
}

/** A `~/.claude-*` folder counts when Claude Code has left its mark in it. */
function looksLikeConfigFolder(folder: string): boolean {
  if (!isFolder(folder)) return false
  return ['.claude.json', '.credentials.json', 'projects'].some((entry) =>
    existsSync(join(folder, entry)),
  )
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function listing(folder: string): string[] {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}

const FOLDER_PREFIX = 'claude-'

/** `~/.claude` gives `claude`, and `~/.claude-work` gives `work`. */
export function nameFromFolder(folder: string): string {
  const base = (folder.split('/').filter(Boolean).pop() ?? '').replace(/^\.+/, '')
  return cleanName(base)
}

/** Turns an alias or a folder name into something that can be an instance name. */
function cleanName(text: string): string {
  const lower = text.toLowerCase()
  const short =
    lower.startsWith(FOLDER_PREFIX) && lower.length > FOLDER_PREFIX.length
      ? lower.slice(FOLDER_PREFIX.length)
      : lower
  return (
    short
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[-_]+/, '')
      .slice(0, 32) || 'claude'
  )
}

/** A valid name that nothing else uses: the wanted one, or the wanted one with a number. */
function freeName(wanted: string, taken: ReadonlySet<string>): string {
  const base = isUsable(wanted) ? wanted : 'instance'
  if (!taken.has(base)) return base
  for (let number = 2; ; number++) {
    const next = `${base.slice(0, 29)}-${number}`
    if (!taken.has(next)) return next
  }
}

function isUsable(name: string): boolean {
  try {
    checkInstanceName(name)
    return true
  } catch {
    return false
  }
}
