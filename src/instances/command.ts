// `mclaude instances`: the plain list, and adding, changing and removing instances.

import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareVersions, isClaudeVariable } from '../claude.ts'
import { UserError } from '../errors.ts'
import { credentialVariables } from '../launch/env.ts'
import { processIsAlive } from '../launch/launches.ts'
import { claudeVersion, findClaude } from '../launch/run.ts'
import { COMMAND, MIN_CLAUDE_VERSION, NEW_INSTANCE_FOLDER_PREFIX, PRODUCT } from '../names.ts'
import { absolutePath, type Env, mclaudeHome, plainCommand, tildePath, userHome } from '../paths.ts'
import { formatTable } from '../table.ts'
import {
  addInstance,
  type Config,
  changeInstance,
  findInstance,
  type Instance,
  type InstanceChange,
  loadConfig,
  removeInstance,
  requireInstance,
  saveConfig,
  setDefaultInstance,
} from './config.ts'
import { credentialInUse, describeCredential } from './credential.ts'
import { nameFromFolder } from './discover.ts'
import { checkPolicy, describePolicy } from './policy.ts'
import { renameInstance } from './rename.ts'
import { flagHoldsSecret, looksSecret } from './secrets.ts'

export interface CommandContext {
  shell: Env
  cwd: string
  out: (line: string) => void
}

export const INSTANCES_USAGE = `Usage:
  ${COMMAND} instances                     List instances and the credential each one uses
  ${COMMAND} instances add <name> [<folder>] [options] [-- <default flags>...]
  ${COMMAND} instances add <folder> [options] [-- <default flags>...]
  ${COMMAND} instances set <name> [options] [-- <default flags>...]
  ${COMMAND} instances rename <name> <new name>
                                         Change what an instance is called. Its pins, summaries
                                         and archived conversations follow the new name
  ${COMMAND} instances default <name>      Choose the instance used with -p and piped input
  ${COMMAND} instances check [<name>]      Check again what an instance's organization allows
  ${COMMAND} instances remove <name>       Forget an instance. Its folder is not touched

Options for add and set:
  --env NAME=VALUE     A variable of the instance's own, such as CLAUDE_CODE_USE_BEDROCK=1
  --pass-env NAME      Take this variable from your shell at launch. The value is not stored
  --folder <folder>    (set) Point the instance at another config folder
  --unset-env NAME     (set) Remove a variable
  --no-pass-env NAME   (set) Stop taking a variable from your shell
  --isolated           (set) Isolate it: nothing of it reaches another instance, and
                       nothing of theirs reaches it. --shared turns sharing back on
  -- <flags>...        Flags added to every launch, such as -- --dangerously-skip-permissions.
                       With set, "--" alone clears them

With a name only, a new instance gets the folder ~/${NEW_INSTANCE_FOLDER_PREFIX}<name>.`

export async function instancesCommand(args: readonly string[], context: CommandContext) {
  const [action, ...rest] = args
  switch (action) {
    case undefined:
    case 'list':
      return listInstances(context)
    case 'add':
      return add(rest, context)
    case 'set':
      return set(rest, context)
    case 'rename':
      return rename(rest, context)
    case 'default':
      return makeDefault(rest, context)
    case 'check':
      return check(rest, context)
    case 'remove':
    case 'rm':
      return remove(rest, context)
    case '--help':
    case '-h':
    case 'help':
      context.out(INSTANCES_USAGE)
      return
    default:
      throw new UserError(`Unknown: ${COMMAND} instances ${action}\n\n${INSTANCES_USAGE}`)
  }
}

async function listInstances({ shell, cwd, out }: CommandContext) {
  const config = loadConfig(mclaudeHome(shell), shell)
  if (config.instances.length === 0) {
    out('There are no instances yet. Add your existing Claude Code first, for example:')
    out(`  ${COMMAND} instances add ~/.claude`)
    return
  }
  const claude = findClaude(shell, cwd)
  // Ask from a folder that belongs to no project, so no project's settings come into it.
  const neutral = neutralFolder(shell)
  const [version, credentials] = await Promise.all([
    claudeVersion(shell, neutral),
    Promise.all(
      config.instances.map((instance) => credentialInUse(instance, shell, claude, neutral)),
    ),
  ])

  out(version ? `Claude Code ${version}` : 'Claude Code (version unknown)')
  if (version && compareVersions(version, MIN_CLAUDE_VERSION) < 0) {
    out(`${PRODUCT} needs Claude Code ${MIN_CLAUDE_VERSION} or later. Run: claude update`)
  }
  out('')

  const rows = [['', 'NAME', 'FOLDER', 'CREDENTIAL IN USE', 'DEFAULT FLAGS']]
  config.instances.forEach((instance, index) => {
    rows.push([
      instance.name === config.defaultInstance ? '*' : '',
      instance.name,
      tildePath(instance.configDir, shell),
      describeCredential(credentials[index] ?? { state: 'unknown', reason: 'not checked' }),
      shownFlags(instance),
    ])
  })
  const lines = formatTable(rows)
  out(lines[0] as string)
  config.instances.forEach((instance, index) => {
    out(lines[index + 1] as string)
    for (const detail of details(instance, shell)) out(`     ${detail}`)
  })

  out('')
  out('* the default instance, used with -p and piped input')
  const notice = shellNotice(shell, config)
  if (notice) out(notice)
}

/** The instance's own variables and the ones it takes from the shell. Values of the latter are never shown. */
function details(instance: Instance, shell: Env): string[] {
  const lines: string[] = []
  // The config file can be edited by hand, so a value is checked again before it is shown.
  const own = Object.entries(instance.env).map(
    ([name, value]) => `${name}=${looksSecret(name, value) ? '(hidden)' : value}`,
  )
  if (own.length > 0) lines.push(`variables: ${own.join(' ')}`)
  if (instance.passEnv.length > 0) {
    const taken = instance.passEnv.map((name) => (shell[name] ? name : `${name} (not set)`))
    lines.push(`from your shell: ${taken.join(', ')}`)
  }
  if (instance.isolated) {
    lines.push('isolated: nothing of it reaches another instance, and nothing of theirs reaches it')
  }
  if (instance.policy?.checkedAt && (!instance.policy.plugin || !instance.policy.hooks)) {
    lines.push(`allowed: ${describePolicy(instance.policy)}`)
  }
  return lines
}

/**
 * Says which Claude Code variables the shell sets, every one by name and
 * never with its value, and that a launch leaves them out. So the user sees
 * what a session does not get, such as a model set in the shell on purpose.
 * The ones that choose a credential or a provider come first.
 */
function shellNotice(shell: Env, config: Config): string | null {
  const set = Object.keys(shell)
    .filter((name) => shell[name] !== undefined && isClaudeVariable(name))
    .sort()
  if (set.length === 0) return null
  const { credential, other } = credentialVariables(set)
  const names = [...credential, ...other]
  const what =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  const taken = config.instances.some((instance) => instance.passEnv.some((name) => shell[name]))
  const except = taken ? ', except where an instance takes one from your shell' : ''
  return (
    `Your shell sets ${what}. ${PRODUCT} leaves them out of every launch${except}, so each instance uses the credential shown.\n` +
    `To give one to an instance on purpose: ${COMMAND} instances set <name> --env NAME=VALUE, or --pass-env NAME to take it from your shell.`
  )
}

interface Parsed {
  positionals: string[]
  env: Record<string, string>
  unsetEnv: string[]
  passEnv: string[]
  noPassEnv: string[]
  folder?: string
  /** True for `--isolated`, false for `--shared`, undefined when neither was typed. */
  isolated?: boolean
  /** Undefined when no `--` was typed. */
  defaultFlags?: string[]
}

/** Options that stand alone, without a value after them. */
const SWITCHES = ['--isolated', '--shared']

function parseOptions(args: readonly string[], allowed: readonly string[]): Parsed {
  const parsed: Parsed = { positionals: [], env: {}, unsetEnv: [], passEnv: [], noPassEnv: [] }
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string
    if (arg === '--') {
      parsed.defaultFlags = args.slice(index + 1)
      break
    }
    if (!arg.startsWith('--')) {
      parsed.positionals.push(arg)
      continue
    }
    if (!allowed.includes(arg)) throw new UserError(`Unknown option: ${arg}\n\n${INSTANCES_USAGE}`)
    if (SWITCHES.includes(arg)) {
      parsed.isolated = arg === '--isolated'
      continue
    }
    const value = args[++index]
    if (value === undefined || value === '--') throw new UserError(`${arg} needs a value.`)
    switch (arg) {
      case '--env': {
        const at = value.indexOf('=')
        if (at < 1) throw new UserError(`--env needs NAME=VALUE, for example --env AWS_PROFILE=dev`)
        parsed.env[value.slice(0, at)] = value.slice(at + 1)
        break
      }
      case '--pass-env':
        parsed.passEnv.push(value)
        break
      case '--unset-env':
        parsed.unsetEnv.push(value)
        break
      case '--no-pass-env':
        parsed.noPassEnv.push(value)
        break
      case '--folder':
        parsed.folder = value
        break
    }
  }
  return parsed
}

async function add(args: readonly string[], { shell, cwd, out }: CommandContext) {
  const parsed = parseOptions(args, ['--env', '--pass-env'])
  const [first, second, ...extra] = parsed.positionals
  if (first === undefined || extra.length > 0) throw new UserError(INSTANCES_USAGE)

  const { name, folder } =
    second !== undefined
      ? { name: first, folder: absolutePath(second, shell, cwd) }
      : suggestInstance(first, shell, cwd)

  const home = mclaudeHome(shell)
  const config = addInstance(
    loadConfig(home, shell),
    {
      name,
      configDir: folder,
      env: parsed.env,
      passEnv: parsed.passEnv,
      defaultFlags: parsed.defaultFlags ?? [],
    },
    home,
  )
  saveConfig(home, config)

  const shown = tildePath(folder, shell)
  if (existsSync(folder)) {
    out(`Added instance "${name}" for the existing folder ${shown}.`)
  } else {
    out(`Added instance "${name}" with the new folder ${shown}.`)
    out('Claude Code creates the folder and asks you to sign in on the first launch.')
  }
  if (config.defaultInstance === name) out('It is the default instance.')
  out(`Start it: ${COMMAND} ${name}`)
}

async function set(args: readonly string[], { shell, cwd, out }: CommandContext) {
  const parsed = parseOptions(args, [
    '--env',
    '--pass-env',
    '--unset-env',
    '--no-pass-env',
    '--folder',
    ...SWITCHES,
  ])
  const [name, ...extra] = parsed.positionals
  if (name === undefined || extra.length > 0) throw new UserError(INSTANCES_USAGE)

  const change: InstanceChange = {
    setEnv: parsed.env,
    unsetEnv: parsed.unsetEnv,
    addPassEnv: parsed.passEnv,
    removePassEnv: parsed.noPassEnv,
  }
  if (parsed.folder !== undefined) change.configDir = absolutePath(parsed.folder, shell, cwd)
  if (parsed.defaultFlags !== undefined) change.defaultFlags = parsed.defaultFlags
  if (parsed.isolated !== undefined) change.isolated = parsed.isolated

  const home = mclaudeHome(shell)
  const config = changeInstance(loadConfig(home, shell), name, change, home)
  saveConfig(home, config)

  const instance = requireInstance(config, name)
  out(`Instance "${name}":`)
  out(`  folder: ${tildePath(instance.configDir, shell)}`)
  out(`  default flags: ${shownFlags(instance) || '(none)'}`)
  for (const detail of details(instance, shell)) out(`  ${detail}`)
}

/** Runs the policy check now, for one instance or for all, and says what it found. */
async function check(args: readonly string[], { shell, cwd, out }: CommandContext) {
  const [name, ...extra] = args
  if (extra.length > 0) throw new UserError(INSTANCES_USAGE)
  const home = mclaudeHome(shell)
  const config = loadConfig(home, shell)
  const instances = name ? [requireInstance(config, name)] : config.instances
  const claude = findClaude(shell, cwd)
  const version = (await claudeVersion(shell, neutralFolder(shell))) ?? ''
  for (const instance of instances) {
    if (!existsSync(instance.configDir)) {
      out(`${instance.name}: its folder does not exist yet. It is checked on its first launch.`)
      continue
    }
    const policy = await checkPolicy(instance, shell, home, claude, version, instance.policy)
    saveConfig(home, changeInstance(loadConfig(home, shell), instance.name, { policy }, home))
    out(`${instance.name}: ${describePolicy(policy)}`)
  }
}

async function rename(args: readonly string[], { shell, out }: CommandContext) {
  const [from, to, ...extra] = args
  if (from === undefined || to === undefined || extra.length > 0) {
    throw new UserError(INSTANCES_USAGE)
  }
  const home = mclaudeHome(shell)
  saveConfig(home, renameInstance(loadConfig(home, shell), home, from, to, processIsAlive))
  out(`Instance "${from}" is now "${to}". Its folder is the same, and so is everything in it.`)
  out(`Start it: ${COMMAND} ${to}`)
}

async function makeDefault(args: readonly string[], { shell, out }: CommandContext) {
  const [name, ...extra] = args
  if (name === undefined || extra.length > 0) throw new UserError(INSTANCES_USAGE)
  const home = mclaudeHome(shell)
  saveConfig(home, setDefaultInstance(loadConfig(home, shell), name))
  out(`"${name}" is now the default instance.`)
}

async function remove(args: readonly string[], { shell, out }: CommandContext) {
  const [name, ...extra] = args
  if (name === undefined || extra.length > 0) throw new UserError(INSTANCES_USAGE)
  const home = mclaudeHome(shell)
  const before = loadConfig(home, shell)
  const instance = findInstance(before, name)
  const after = removeInstance(before, name)
  saveConfig(home, after)
  out(`Removed instance "${name}" from ${PRODUCT}. Its folder is untouched.`)
  if (instance) {
    out(`Start it without ${PRODUCT}: ${plainCommand(instance.configDir, shell)}`)
  }
  if (before.defaultInstance === name && after.defaultInstance) {
    out(`The default instance is now "${after.defaultInstance}".`)
  }
}

/** The default flags for a list. A flag that holds a credential, put there by hand, is not shown. */
function shownFlags(instance: Instance): string {
  return instance.defaultFlags.map((flag) => (flagHoldsSecret(flag) ? '(hidden)' : flag)).join(' ')
}

/** A folder to run helper calls in: mclaude's own when it exists, else the system's temporary one. */
function neutralFolder(shell: Env): string {
  const home = mclaudeHome(shell)
  return existsSync(home) ? home : tmpdir()
}

/**
 * A name and a folder from one word: a folder gives its name, and a name
 * gives the folder `~/.claude-<name>`.
 */
export function suggestInstance(typed: string, shell: Env, cwd: string) {
  if (looksLikePath(typed)) {
    const folder = absolutePath(typed, shell, cwd)
    return { name: nameFromFolder(folder), folder }
  }
  return { name: typed, folder: join(userHome(shell), `${NEW_INSTANCE_FOLDER_PREFIX}${typed}`) }
}

function looksLikePath(text: string): boolean {
  return text.includes('/') || text.startsWith('~') || text.startsWith('.')
}

export { nameFromFolder }
