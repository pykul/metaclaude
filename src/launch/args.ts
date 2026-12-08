// Reading the arguments that go on to `claude`.
//
// mclaude passes them through unchanged. It only looks for three things:
// its own flags, a `--resume` value it may have to resolve, and whether the
// launch is a session or a `claude` command such as `auth` or `plugin`.
// It stops reading at `--`, as `claude` does: what follows is a prompt.

import { CLAUDE_SUBCOMMANDS } from '../claude.ts'
import { UserError } from '../errors.ts'
import { ATTACH_FLAG, INCOGNITO_FLAG, NO_DEFAULT_FLAGS } from '../names.ts'

/**
 * The two kinds of incognito session. Both start empty.
 *
 * - `login`: in the instance's own folder, so with its login, with every
 *   customization off and nothing written to disk. The conversation is gone
 *   when the session ends.
 * - `separate`: in an empty folder of its own, which has a login of its own.
 *   When the session ends, its conversation is saved or deleted, as the person chooses.
 */
export type IncognitoKind = 'login' | 'separate'
export const INCOGNITO_KINDS: readonly IncognitoKind[] = ['login', 'separate']

export interface OwnFlags {
  /** Leave out the instance's default flags for this launch. */
  noDefaultFlags: boolean
  /** Start an incognito session of this kind. Null for an ordinary session. */
  incognito: IncognitoKind | null
  /** Assets to attach for this launch only, as typed. */
  attach: string[]
}

/** Where the options end: the index of `--`, or the length of the list. */
export function endOfOptions(args: readonly string[]): number {
  const index = args.indexOf('--')
  return index === -1 ? args.length : index
}

/** Removes mclaude's own flags and reports them. The rest keeps its order. */
export function takeOwnFlags(args: readonly string[]): { args: string[]; own: OwnFlags } {
  const end = endOfOptions(args)
  const own: OwnFlags = { noDefaultFlags: false, incognito: null, attach: [] }
  const rest: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string
    if (index >= end) rest.push(arg)
    else if (arg === NO_DEFAULT_FLAGS) own.noDefaultFlags = true
    else if (arg === INCOGNITO_FLAG) own.incognito = 'login'
    else if (arg.startsWith(`${INCOGNITO_FLAG}=`)) {
      const kind = arg.slice(INCOGNITO_FLAG.length + 1)
      if (!INCOGNITO_KINDS.includes(kind as IncognitoKind)) {
        throw new UserError(
          `${INCOGNITO_FLAG} takes no value, or one of: ${INCOGNITO_KINDS.join(', ')}. ` +
            `Alone, it uses the instance's own login and saves nothing. ` +
            `${INCOGNITO_FLAG}=separate uses a folder of its own, and asks at the end whether to keep the conversation.`,
        )
      }
      own.incognito = kind as IncognitoKind
    } else if (arg === ATTACH_FLAG && index + 1 < end) own.attach.push(args[++index] as string)
    else if (arg.startsWith(`${ATTACH_FLAG}=`)) own.attach.push(arg.slice(ATTACH_FLAG.length + 1))
    else rest.push(arg)
  }
  return { args: rest, own }
}

export interface ResumeFlag {
  /** Position of `--resume`, `-r` or `--resume=<value>`. */
  index: number
  /** The session ID, name or path that follows. Null opens Claude Code's picker. */
  value: string | null
  /** True for the `--resume=<value>` form. */
  inline: boolean
}

/**
 * Finds `--resume`. Its value is optional in `claude`: the next argument is
 * the value unless it looks like an option.
 */
export function findResume(args: readonly string[]): ResumeFlag | null {
  const end = endOfOptions(args)
  for (let index = 0; index < end; index++) {
    const arg = args[index] as string
    if (arg.startsWith('--resume=')) {
      return { index, value: arg.slice('--resume='.length) || null, inline: true }
    }
    if (arg === '--resume' || arg === '-r') {
      const next = index + 1 < end ? args[index + 1] : undefined
      const value = next !== undefined && !looksLikeOption(next) ? next : null
      return { index, value, inline: false }
    }
  }
  return null
}

/** Puts another value in place of the one `--resume` carried. */
export function withResumeValue(
  args: readonly string[],
  flag: ResumeFlag,
  value: string,
): string[] {
  const next = [...args]
  if (flag.inline) next[flag.index] = `--resume=${value}`
  else next[flag.index + 1] = value
  return next
}

/** True when the first argument is a `claude` command, so no session starts. */
export function isSubcommand(args: readonly string[]): boolean {
  const first = args[0]
  return first !== undefined && CLAUDE_SUBCOMMANDS.has(first)
}

/** True for `-p` or `--print`: Claude Code runs without its interactive screen. */
export function isPrintMode(args: readonly string[]): boolean {
  return args.slice(0, endOfOptions(args)).some((arg) => arg === '-p' || arg === '--print')
}

/** The same test `claude` applies before it takes an argument as an option's value. */
export function looksLikeOption(arg: string): boolean {
  return arg.length > 1 && arg.startsWith('-')
}

const BARE_WORD = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * True when a first argument reads like a name and not like a prompt: one
 * word, no spaces. A mistyped instance name must not be sent to Claude as a
 * prompt, so the launcher stops on such a word when it names no instance.
 */
export function looksLikeName(arg: string): boolean {
  return BARE_WORD.test(arg)
}
