// Instances and where they are kept: `<mclaude folder>/config.json`.
//
// An instance is a name, a config folder, its own variables and default flags.
// A secret is never stored here. An instance that takes a key from the shell
// stores only the variable's name, in `passEnv`.

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { CLAUDE_SUBCOMMANDS } from '../claude.ts'
import { UserError } from '../errors.ts'
import { COMMAND, CONFIG_DIR_VARIABLE, CONFIG_FILE, OWN_COMMANDS, PRODUCT } from '../names.ts'
import { type Env, expandTilde, folderKey, isInside } from '../paths.ts'
import { flagHoldsSecret, hasSecretShape, looksSecret, quoted } from './secrets.ts'

export const CONFIG_VERSION = 1

export interface Instance {
  name: string
  /** The Claude Code config folder, as an absolute path. */
  configDir: string
  /** The instance's own variables, such as a provider selector. Never a secret. */
  env: Record<string, string>
  /** Names of variables to take from the shell at launch. Values are not stored. */
  passEnv: string[]
  /** Flags added to every launch of this instance. */
  defaultFlags: string[]
  /**
   * True when the instance shares nothing: its assets reach no other
   * instance, and no other instance's assets reach it. Left out means it shares.
   */
  isolated?: boolean
  /** What the instance allows, as the policy check last found it. */
  policy?: Policy
}

/**
 * How much of mclaude an instance takes, which an organization's settings can limit.
 * - `full`: the plugin and its mod load.
 * - `no-mod`: the plugin loads, and its mod has not been seen in a running session. No pane and no row.
 * - `launcher`: no plugin. Everything arrives through launch flags.
 */
export type Mode = 'full' | 'no-mod' | 'launcher'

export interface Policy {
  /** True when Claude Code accepted the plugin for one session. */
  plugin: boolean
  /** True when the plugin's SessionStart hook ran. Otherwise the index goes into the system prompt. */
  hooks: boolean
  /**
   * When the plugin's mod last reported from a running session, as an ISO
   * time. The check cannot see the mod: it only runs in a real session.
   */
  modSeenAt?: string
  /** The Claude Code version the check ran on. */
  claude: string
  /** When it ran, as an ISO time. */
  checkedAt: string
}

export function modeOf(policy: Policy): Mode {
  if (!policy.plugin) return 'launcher'
  return policy.modSeenAt ? 'full' : 'no-mod'
}

export interface Config {
  version: number
  /** The instance used with `-p` and piped input. */
  defaultInstance: string | null
  instances: Instance[]
}

export function emptyConfig(): Config {
  return { version: CONFIG_VERSION, defaultInstance: null, instances: [] }
}

export function configPath(home: string): string {
  return join(home, CONFIG_FILE)
}

/**
 * Reads the config. A missing file is an empty config, not an error. The file
 * can be edited by hand, so what it holds is checked again here.
 */
export function loadConfig(home: string, env: Env = process.env): Config {
  const path = configPath(home)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyConfig()
    throw new UserError(`Cannot read ${path}: ${(error as Error).message}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new UserError(`${path} is not valid JSON: ${(error as Error).message}`)
  }
  return parseConfig(raw, path, env)
}

function parseConfig(raw: unknown, path: string, env: Env): Config {
  if (!isRecord(raw)) throw new UserError(`${path} must hold a JSON object.`)
  const version = raw.version
  if (typeof version !== 'number') throw new UserError(`${path} has no version number.`)
  if (version > CONFIG_VERSION) {
    throw new UserError(
      `${path} was written by a newer ${PRODUCT} (format ${version}). This one reads format ${CONFIG_VERSION}.`,
    )
  }
  const list = Array.isArray(raw.instances) ? raw.instances : []
  const instances = list.map((item, index) => parseInstance(item, index, path, env))
  const seen = new Set<string>()
  for (const instance of instances) {
    if (seen.has(instance.name)) {
      throw new UserError(`${path}: two instances are named "${instance.name}".`)
    }
    seen.add(instance.name)
  }
  const named = typeof raw.defaultInstance === 'string' ? raw.defaultInstance : null
  const defaultInstance = instances.some((instance) => instance.name === named)
    ? named
    : (instances[0]?.name ?? null)
  return { version: CONFIG_VERSION, defaultInstance, instances }
}

function parseInstance(raw: unknown, index: number, path: string, env: Env): Instance {
  if (!isRecord(raw) || typeof raw.name !== 'string' || typeof raw.configDir !== 'string') {
    throw new UserError(`${path}: instance ${index + 1} needs a name and a configDir.`)
  }
  if (!NAME_PATTERN.test(raw.name)) {
    throw new UserError(`${path}: instance ${index + 1} has a name that cannot be used.`)
  }
  // A relative folder would mean a different place in every working directory.
  const configDir = expandTilde(raw.configDir, env)
  if (!isAbsolute(configDir)) {
    throw new UserError(
      `${path}: instance "${raw.name}" needs its configDir as a full path, starting with "/" or "~/".`,
    )
  }
  const variables: Record<string, string> = {}
  if (isRecord(raw.env)) {
    for (const [name, value] of Object.entries(raw.env)) {
      if (typeof value === 'string') variables[name] = value
    }
  }
  return {
    name: raw.name,
    configDir,
    env: variables,
    passEnv: stringList(raw.passEnv),
    defaultFlags: stringList(raw.defaultFlags),
    ...(raw.isolated === true ? { isolated: true } : {}),
    ...parsePolicy(raw.policy),
  }
}

function parsePolicy(raw: unknown): { policy?: Policy } {
  if (!isRecord(raw) || typeof raw.plugin !== 'boolean') return {}
  return {
    policy: {
      plugin: raw.plugin,
      hooks: raw.hooks === true,
      ...(typeof raw.modSeenAt === 'string' ? { modSeenAt: raw.modSeenAt } : {}),
      claude: typeof raw.claude === 'string' ? raw.claude : '',
      checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt : '',
    },
  }
}

/**
 * Writes the config through a temporary file, readable by the user only. The
 * temporary file has a name nobody can predict and must not exist yet, so the
 * write cannot be led through a link someone left in its place.
 */
export function saveConfig(home: string, config: Config): void {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const path = configPath(home)
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  renameSync(temporary, path)
}

export function findInstance(config: Config, name: string): Instance | undefined {
  return config.instances.find((instance) => instance.name === name)
}

export function requireInstance(config: Config, name: string): Instance {
  const instance = findInstance(config, name)
  if (!instance) throw new UserError(noSuchInstance(config, name))
  return instance
}

export function noSuchInstance(config: Config, name: string): string {
  const names = config.instances.map((instance) => instance.name)
  const known = names.length > 0 ? `Instances: ${names.join(', ')}.` : 'There are no instances yet.'
  return `No instance is named ${quoted(name)}. ${known}`
}

export function defaultInstance(config: Config): Instance | undefined {
  return config.defaultInstance ? findInstance(config, config.defaultInstance) : undefined
}

const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/

/** A name is lower-case letters, digits, `-` and `_`, and is no first word that mclaude or claude keeps for itself. */
export function checkInstanceName(name: string): void {
  if (!NAME_PATTERN.test(name)) {
    throw new UserError(
      `"${name}" cannot be an instance name. Use lower-case letters, digits, "-" and "_", at most 32 characters, starting with a letter or digit.`,
    )
  }
  if ((OWN_COMMANDS as readonly string[]).includes(name)) {
    throw new UserError(
      `"${name}" is a word that ${COMMAND} keeps for itself, so it cannot be an instance name.`,
    )
  }
  if (CLAUDE_SUBCOMMANDS.has(name)) {
    throw new UserError(`"${name}" is a claude command, so it cannot be an instance name.`)
  }
}

const VARIABLE_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export function checkVariableName(name: string): void {
  if (!VARIABLE_PATTERN.test(name)) {
    throw new UserError(
      hasSecretShape(name)
        ? 'That is a value, not a variable name. Give the name of the variable that holds it.'
        : `"${name}" is not a valid variable name.`,
    )
  }
  if (name === CONFIG_DIR_VARIABLE) {
    throw new UserError(
      `${CONFIG_DIR_VARIABLE} comes from the instance's folder. Change the folder instead.`,
    )
  }
}

/** Refuses a variable that mclaude must not store. The value is never echoed. */
export function checkStorable(name: string, value: string): void {
  checkVariableName(name)
  if (looksSecret(name, value)) {
    throw new UserError(
      `${name} looks like a credential, and ${PRODUCT} never stores one. ` +
        `To hand it to this instance from your shell at launch, use: --pass-env ${name}`,
    )
  }
}

export interface InstanceDraft {
  name: string
  configDir: string
  env?: Record<string, string>
  passEnv?: string[]
  defaultFlags?: string[]
  isolated?: boolean
}

/** Adds an instance. The first one becomes the default. */
export function addInstance(config: Config, draft: InstanceDraft, home: string): Config {
  checkInstanceName(draft.name)
  if (findInstance(config, draft.name)) {
    throw new UserError(`An instance named "${draft.name}" already exists.`)
  }
  checkConfigDir(config, draft.configDir, home)
  const instance = buildInstance(draft)
  return {
    ...config,
    defaultInstance: config.defaultInstance ?? instance.name,
    instances: [...config.instances, instance],
  }
}

export interface InstanceChange {
  configDir?: string
  setEnv?: Record<string, string>
  unsetEnv?: string[]
  addPassEnv?: string[]
  removePassEnv?: string[]
  /** Replaces the default flags. An empty list clears them. */
  defaultFlags?: string[]
  /** Switches sharing off or on. */
  isolated?: boolean
  /** Records what the policy check found. */
  policy?: Policy
}

export function changeInstance(
  config: Config,
  name: string,
  change: InstanceChange,
  home: string,
): Config {
  const current = requireInstance(config, name)
  if (change.configDir !== undefined && change.configDir !== current.configDir) {
    checkConfigDir(config, change.configDir, home, name)
  }
  const env = { ...current.env, ...change.setEnv }
  for (const variable of change.unsetEnv ?? []) delete env[variable]
  const dropped = new Set(change.removePassEnv ?? [])
  const passEnv = [...current.passEnv, ...(change.addPassEnv ?? [])].filter(
    (variable) => !dropped.has(variable),
  )
  const policy = change.policy ?? (change.configDir === undefined ? current.policy : undefined)
  const built = buildInstance({
    name,
    configDir: change.configDir ?? current.configDir,
    env,
    passEnv,
    defaultFlags: change.defaultFlags ?? current.defaultFlags,
    isolated: change.isolated ?? current.isolated ?? false,
  })
  // A check belongs to a folder. A new folder has to be checked again.
  const next: Instance = policy ? { ...built, policy } : built
  return {
    ...config,
    instances: config.instances.map((instance) => (instance.name === name ? next : instance)),
  }
}

/** Removes the definition only. The config folder is never touched. */
export function removeInstance(config: Config, name: string): Config {
  requireInstance(config, name)
  const instances = config.instances.filter((instance) => instance.name !== name)
  const defaultName =
    config.defaultInstance === name ? (instances[0]?.name ?? null) : config.defaultInstance
  return { ...config, defaultInstance: defaultName, instances }
}

export function setDefaultInstance(config: Config, name: string): Config {
  requireInstance(config, name)
  return { ...config, defaultInstance: name }
}

function buildInstance(draft: InstanceDraft): Instance {
  const env = draft.env ?? {}
  for (const [name, value] of Object.entries(env)) checkStorable(name, value)
  const passEnv = [...new Set(draft.passEnv ?? [])]
  for (const name of passEnv) checkVariableName(name)
  const defaultFlags = draft.defaultFlags ?? []
  if (defaultFlags.some(flagHoldsSecret)) {
    throw new UserError(
      `One of the default flags looks like it holds a credential, and ${PRODUCT} never stores one. ` +
        'Keep the credential in a settings file or in your shell, and point the flag at that.',
    )
  }
  return {
    name: draft.name,
    configDir: draft.configDir,
    env,
    passEnv,
    defaultFlags,
    ...(draft.isolated ? { isolated: true } : {}),
  }
}

function checkConfigDir(config: Config, configDir: string, home: string, except?: string): void {
  if (existsSync(configDir) && !statSync(configDir).isDirectory()) {
    throw new UserError(`${configDir} is a file. An instance needs a folder.`)
  }
  const wanted = folderKey(configDir)
  if (isInside(wanted, folderKey(home))) {
    throw new UserError(
      `${configDir} is inside ${PRODUCT}'s own folder. Keep an instance outside it, so it survives an uninstall.`,
    )
  }
  const clash = config.instances.find(
    (instance) => instance.name !== except && folderKey(instance.configDir) === wanted,
  )
  if (clash) throw new UserError(`Instance "${clash.name}" already uses ${configDir}.`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}
