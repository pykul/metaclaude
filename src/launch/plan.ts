// Turns what was typed after `mclaude` into one launch of `claude`: which
// instance, which arguments, which environment and which folder. Nothing is
// started here.

import { existsSync, statSync } from 'node:fs'
import { NO_BACKGROUND_VARIABLE, SAFE_MODE_FLAG, SKIP_HISTORY_VARIABLE } from '../claude.ts'
import { UserError } from '../errors.ts'
import {
  type Config,
  defaultInstance,
  findInstance,
  type Instance,
  noSuchInstance,
} from '../instances/config.ts'
import { quoted } from '../instances/secrets.ts'
import { COMMAND } from '../names.ts'
import { type Env, folderKey } from '../paths.ts'
import { describeSessions, sessionTable } from '../sessions/describe.ts'
import type { SessionFile } from '../sessions/index.ts'
import { resolveResume } from '../sessions/resolve.ts'
import { summarizeTranscript } from '../transcript/index.ts'
import {
  endOfOptions,
  findResume,
  isPrintMode,
  isSubcommand,
  looksLikeName,
  looksLikeOption,
  type OwnFlags,
  takeOwnFlags,
  withResumeValue,
} from './args.ts'
import { cleanEnvironment } from './env.ts'

export interface LaunchInput {
  config: Config
  /** Everything typed after `mclaude`. */
  argv: readonly string[]
  /** The environment mclaude was started with. */
  shell: Env
  cwd: string
  /** True when mclaude can ask a question: both input and output are a terminal. */
  interactive: boolean
  /** The instance already picked on the screen, if the screen was shown. */
  chosen?: Instance
  /** The folder an incognito session of an instance uses in place of the instance's own. */
  incognitoFolder?: (instance: Instance) => string
  /** Asks for an instance to be picked. Called only when `interactive` is true. */
  choose: (config: Config) => Promise<Instance>
}

export interface LaunchPlan {
  instance: Instance
  /** The arguments for `claude`. */
  args: string[]
  /** The exact environment for `claude`. */
  env: Record<string, string>
  /** The folder to start `claude` in. */
  cwd: string
  /** Lines to show the person before `claude` starts. */
  notes: string[]
  /** mclaude's own flags, as typed. */
  own: OwnFlags
  /** False for a `claude` command such as `auth` or `plugin`, which starts no session. */
  session: boolean
  /** The full ID of the session to resume, when mclaude worked it out. */
  resumedSession?: string
}

const MAX_LISTED = 10

export async function planLaunch(input: LaunchInput): Promise<LaunchPlan> {
  const { config, argv, shell } = input
  if (config.instances.length === 0) {
    throw new UserError(
      'There are no instances yet. Add your existing Claude Code first, for example:\n' +
        `  ${COMMAND} instances add ~/.claude\n` +
        `Then add others by name or folder. See: ${COMMAND} --help`,
    )
  }

  const first = argv[0]
  const named = first === undefined ? undefined : findInstance(config, first)
  const typed = named ? argv.slice(1) : [...argv]
  if (!named && first !== undefined && looksLikeName(first) && !isSubcommand(argv)) {
    throw new UserError(
      `${noSuchInstance(config, first)}\n` +
        `To send ${quoted(first)} to Claude as a prompt, name the instance first: ${COMMAND} <instance> <prompt>`,
    )
  }

  const { args: passed, own } = takeOwnFlags(typed)
  let args = passed
  let instance = named
  let cwd = input.cwd
  const notes: string[] = []
  let resumedSession: string | undefined

  const resume = findResume(args)
  if (own.incognito && (resume || continues(args))) {
    throw new UserError(
      'An incognito session starts empty, so it cannot resume one. Leave out --incognito to resume.',
    )
  }
  if (resume?.value) {
    const target = resolveResume(resume.value, config.instances, named, {
      env: shell,
      cwd: input.cwd,
    })
    switch (target.kind) {
      case 'session': {
        instance = target.instance
        resumedSession = target.file.sessionId
        args = withResumeValue(args, resume, target.file.sessionId)
        const folder = await recordedFolder(target.file)
        if (folder?.exists) {
          if (folderKey(folder.path) !== folderKey(cwd)) {
            // The command was typed in another folder. Say where Claude will be working.
            const paths = typedRelativePath(args)
              ? ' Relative paths you typed are read from there.'
              : ''
            notes.push(`Resuming in ${folder.path}.${paths}`)
          }
          cwd = folder.path
        } else if (folder) {
          notes.push(`The session's folder ${folder.path} is gone. Resuming from ${cwd}.`)
        }
        break
      }
      case 'path':
        instance = target.instance
        break
      case 'ambiguous':
        throw new UserError(
          `"${resume.value}" is the start of ${target.matches.length} session IDs. Type more of the one you mean` +
            `${named ? '' : ', or name its instance first'}:\n${await listed(target.matches, shell)}`,
        )
      case 'elsewhere':
        throw new UserError(
          `Instance "${named?.name}" has no session that starts with "${resume.value}". Another instance does:\n` +
            `${await listed(target.matches, shell)}\n` +
            `Leave the instance out and ${COMMAND} finds it: ${COMMAND} --resume ${resume.value}`,
        )
      case 'name':
        break
    }
  }

  instance ??= input.chosen ?? (await pickInstance(input, args))

  const session = !isSubcommand(args)
  const defaults = own.noDefaultFlags || !session ? [] : instance.defaultFlags
  // A separate incognito session runs in a folder of its own, with the instance's variables.
  const started =
    own.incognito === 'separate' && input.incognitoFolder
      ? { ...instance, configDir: input.incognitoFolder(instance) }
      : instance
  const clean = cleanEnvironment(shell, started)
  // The other kind stays in the instance's folder, for its login, and has
  // Claude Code leave out everything else of the instance and write nothing down.
  const inPlace = own.incognito === 'login' && session
  if (inPlace) clean.env[SKIP_HISTORY_VARIABLE] = '1'
  // An incognito session of either kind ends with its terminal. In the
  // background it would run on after the launcher has asked what to do with
  // the conversation and emptied the folder, or it would keep a conversation
  // going that was to leave nothing behind. Claude Code has a switch for one
  // session, and with it `/background`, the left arrow and `--bg` are off.
  if (own.incognito) clean.env[NO_BACKGROUND_VARIABLE] = '1'
  for (const name of clean.missing) {
    notes.push(
      `Instance "${instance.name}" takes ${name} from your shell, and your shell does not set it.`,
    )
  }
  return {
    instance,
    args: withDefaultFlags(inPlace ? [SAFE_MODE_FLAG, ...defaults] : defaults, args),
    env: clean.env,
    cwd,
    notes,
    own,
    session,
    ...(resumedSession ? { resumedSession } : {}),
  }
}

/**
 * Puts the default flags after a prompt typed first, and before everything
 * else. Before the typed options, so an option typed by hand wins where
 * `claude` takes the last one. After a leading prompt, because an option that
 * takes a list or an optional value, such as `--add-dir` or `--debug`, reads a
 * prompt that follows it as its own value (observed on v2.1.337).
 */
export function withDefaultFlags(defaults: readonly string[], args: readonly string[]): string[] {
  let lead = 0
  while (lead < args.length && !looksLikeOption(args[lead] as string)) lead++
  return [...args.slice(0, lead), ...defaults, ...args.slice(lead)]
}

/** True for `--continue`, which goes on with the newest session of the folder. */
function continues(args: readonly string[]): boolean {
  return args.slice(0, endOfOptions(args)).some((arg) => arg === '--continue' || arg === '-c')
}

/** True when an argument is plainly a path relative to where the command was typed. */
function typedRelativePath(args: readonly string[]): boolean {
  return args
    .slice(0, endOfOptions(args))
    .some((arg) => /^\.\.?\//.test(arg) || /=\.\.?\//.test(arg))
}

/** No instance was named and none follows from a session: one instance, the default, or a question. */
async function pickInstance(input: LaunchInput, args: readonly string[]): Promise<Instance> {
  const { config } = input
  if (config.instances.length === 1) return config.instances[0] as Instance
  if (input.interactive && !isPrintMode(args)) return input.choose(config)
  const fallback = defaultInstance(config)
  if (!fallback) {
    throw new UserError(
      `No default instance is set. Name one: ${COMMAND} <instance> ..., or set it: ${COMMAND} instances default <name>`,
    )
  }
  return fallback
}

/** The folder a session was working in, and whether it is still there. Null when none is recorded. */
async function recordedFolder(
  file: SessionFile,
): Promise<{ path: string; exists: boolean } | null> {
  let path: string | undefined
  try {
    path = (await summarizeTranscript(file.path)).cwd
  } catch {
    return null
  }
  if (path === undefined) return null
  return { path, exists: existsSync(path) && statSync(path).isDirectory() }
}

async function listed(matches: readonly SessionFile[], env: Env): Promise<string> {
  const shown = matches.slice(0, MAX_LISTED)
  const lines = sessionTable(await describeSessions(shown), env).map((line) => `  ${line}`)
  if (matches.length > shown.length) lines.push(`  and ${matches.length - shown.length} more`)
  return lines.join('\n')
}
