#!/usr/bin/env bun
// The `mclaude` command: reads the arguments and hands them to the right part.

import { isatty } from 'node:tty'
import {
  archiveCommand,
  LIBRARY_USAGE,
  libraryCommand,
  pinCommand,
  pinsCommand,
  summarizeCommand,
  unpinCommand,
} from './assets/command.ts'
import { UserError } from './errors.ts'
import { type CommandContext, INSTANCES_USAGE, instancesCommand } from './instances/command.ts'
import { HOOKS, runHook } from './internal/hook.ts'
import { viewCommand } from './internal/view.ts'
import { launchCommand, type Streams } from './launch/command.ts'
import { claudeVersion } from './launch/run.ts'
import {
  ATTACH_FLAG,
  COMMAND,
  INCOGNITO_FLAG,
  NO_DEFAULT_FLAGS,
  OWN_COMMANDS,
  PRODUCT,
  TAGLINE,
  VERSION,
} from './names.ts'
import type { Env } from './paths.ts'
import { SESSIONS_USAGE, sessionsCommand } from './sessions/command.ts'
import { printable } from './table.ts'
import { UNINSTALL_USAGE, uninstallCommand } from './uninstall.ts'

export const USAGE = `${PRODUCT} ${VERSION}: ${TAGLINE}

An instance is one Claude Code config folder, with its own login, memory,
skills and history. Usually you have one for each account.

Start a session:
  ${COMMAND}                                    Open the first screen: choose an instance, then start a
                                             session, resume one or go incognito. Leaving that
                                             session brings you back to the screen
  ${COMMAND} <instance> [claude arguments...]   Start Claude Code in an instance
  ${COMMAND} [claude arguments...]              The same, in an instance you pick
  ${COMMAND} --resume <ID>                      Resume a session in the instance that owns it.
                                             The start of the ID is enough
  ${COMMAND} sessions                           List recent sessions across instances

Arguments go to claude unchanged, so these all work:
  ${COMMAND} work --model opus
  ${COMMAND} work -p "summarize this repository"
  ${COMMAND} work auth login

Options of ${COMMAND} itself, for one launch:
  ${ATTACH_FLAG} <item>       Attach an item of the library to this session only. Can be repeated
  ${INCOGNITO_FLAG}           Start empty, with the instance's own login: nothing pinned, no memory,
                        none of your skills, plugins or CLAUDE.md files (Claude Code's safe
                        mode). Nothing is saved: the conversation is gone when you leave it
  ${INCOGNITO_FLAG}=separate  The same in an empty folder of its own, with a login of its own.
                        When you leave it, you are asked whether to keep the conversation
  ${NO_DEFAULT_FLAGS}    Leave out the instance's default flags
  ${ATTACH_FLAG} is ${PRODUCT}'s. "${COMMAND} <instance> attach <id>" is Claude Code's own command,
  which opens a background session in this terminal.

The library: what your instances hold that a session can use
  ${COMMAND} library            List its items: conversations, summaries, skills and memory files.
                             More: ${COMMAND} help library
  ${COMMAND} pin <item>         Attach an item in every session. Also: unpin, pins
  ${COMMAND} summarize <ID>     Write a summary of a conversation, to attach in its place
  ${COMMAND} archive <ID>       Keep a conversation past Claude Code's cleanup
  /mclaude                   In a session: opens the library, to read, search, attach and pin

Instances:
  ${COMMAND} instances          List instances and the credential each uses. Add, rename, set
                             default flags, isolate or remove one. More: ${COMMAND} help instances
  ${COMMAND} uninstall          Remove ${PRODUCT}. The logins, settings and conversations of your
                             instances are not touched. More: ${COMMAND} help uninstall

  -h, --help            Show this help. For claude's own help: ${COMMAND} <instance> --help
  -v, --version         Show the versions of ${COMMAND} and Claude Code

Every instance starts with a clean environment: the ANTHROPIC_* and CLAUDE_*
variables of your shell are left out unless the instance lists them, so the
instance's own login is used. "${COMMAND} instances" names the ones your shell sets.`

export type { Streams } from './launch/command.ts'

/** Runs one `mclaude` command and returns the exit code. */
export async function main(
  argv: readonly string[],
  shell: Env,
  cwd: string,
  streams: Streams,
): Promise<number> {
  const context: CommandContext = { shell, cwd, out: streams.out }
  const [first, ...rest] = argv

  if (first === 'help' || (argv.length === 1 && (first === '--help' || first === '-h'))) {
    streams.out(helpFor(argv[1]))
    return 0
  }
  if (argv.length === 1 && (first === '--version' || first === '-v' || first === 'version')) {
    streams.out(`${COMMAND} ${VERSION}`)
    streams.out(`Claude Code ${(await claudeVersion(shell, cwd)) ?? 'not found'}`)
    return 0
  }
  switch (first) {
    case 'instances':
      await instancesCommand(rest, context)
      return 0
    case 'sessions':
      await sessionsCommand(rest, context)
      return 0
    case 'library':
      await libraryCommand(rest, context)
      return 0
    case 'pin':
      await pinCommand(rest, context)
      return 0
    case 'unpin':
      await unpinCommand(rest, context)
      return 0
    case 'pins':
      await pinsCommand(rest, context)
      return 0
    case 'archive':
      await archiveCommand(rest, context)
      return 0
    case 'summarize':
      await summarizeCommand(rest, context)
      return 0
    case 'uninstall':
      return uninstallCommand(rest, context, isatty(0) && isatty(1))
    case 'hook':
      return hookCommand(rest, shell)
    case 'internal':
      return internalCommand(rest, shell, cwd)
    default:
      break
  }
  if (first !== undefined && (OWN_COMMANDS as readonly string[]).includes(first)) {
    throw new UserError(`"${COMMAND} ${first}" is not a command. See: ${COMMAND} --help`)
  }
  return launchCommand(argv, shell, cwd, streams)
}

/** What Claude Code runs through the plugin's hooks. It answers on standard output. */
async function hookCommand(args: readonly string[], shell: Env): Promise<number> {
  const name = HOOKS.find((hook) => hook === args[0])
  if (!name) throw new UserError(`Unknown hook: ${args[0] ?? '(none)'}`)
  const input = await new Response(Bun.stdin.stream()).text()
  const answer = await runHook(name, input, shell)
  if (answer) process.stdout.write(`${answer}\n`)
  return 0
}

/** Commands mclaude runs on itself. They are not for typing. */
async function internalCommand(args: readonly string[], shell: Env, cwd: string): Promise<number> {
  const [action, ...rest] = args
  if (action === 'screen') {
    const [screen, resultFile, ...more] = rest
    if (!screen || !resultFile)
      throw new UserError('internal screen needs a name and a result file.')
    // Loaded only here, so an ordinary launch does not pay for the screen code.
    const { runScreen } = await import('./ui/main.tsx')
    return runScreen(screen, resultFile, more, shell, cwd)
  }
  // Everything else is a request from the plugin's mod. It reads JSON back, also for a refusal.
  const stdin = action === 'save-summary' ? await new Response(Bun.stdin.stream()).text() : ''
  try {
    process.stdout.write(`${await viewCommand(args, shell, stdin)}\n`)
    return 0
  } catch (error) {
    if (!(error instanceof UserError)) throw error
    process.stdout.write(`${JSON.stringify({ error: error.message })}\n`)
    return 1
  }
}

function helpFor(topic: string | undefined): string {
  switch (topic) {
    case 'instances':
      return INSTANCES_USAGE
    case 'sessions':
      return SESSIONS_USAGE
    case 'library':
    case 'pin':
    case 'unpin':
    case 'pins':
    case 'archive':
    case 'summarize':
      return LIBRARY_USAGE
    case 'uninstall':
      return UNINSTALL_USAGE
    default:
      return USAGE
  }
}

if (import.meta.main) {
  // A reader that stops early, as in `mclaude sessions | head`, is not an error.
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') process.exit(0)
  })
  // Everything mclaude prints itself goes through here. Names and folders
  // from transcripts and config files can hold terminal control sequences.
  const safe = (text: string) => printable(text, true)
  try {
    const code = await main(process.argv.slice(2), process.env, process.cwd(), {
      out: (line) => console.log(safe(line)),
      err: (line) => console.error(safe(line)),
    })
    process.exit(code)
  } catch (error) {
    if (error instanceof UserError) {
      console.error(safe(`${COMMAND}: ${error.message}`))
      process.exit(error.code)
    }
    console.error(safe(`${COMMAND}: unexpected error: ${(error as Error).message}`))
    if (process.env.MCLAUDE_DEBUG) console.error((error as Error).stack)
    process.exit(1)
  }
}
