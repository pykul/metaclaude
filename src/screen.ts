// Opening mclaude's screens from the launcher.
//
// A screen runs in a helper process: this same program, started again with
// the terminal handed over. When the helper ends, nothing of mclaude is left
// reading the keyboard, so `claude` gets every key. The launcher itself never
// reads the terminal.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { INCOGNITO_KINDS, type IncognitoKind } from './launch/args.ts'
import { handoffName, isJobId } from './launch/launches.ts'
import { type Env, mclaudeHome } from './paths.ts'
import { selfCommand } from './self.ts'

export type ScreenChoice =
  | {
      kind: 'launch'
      instance: string
      /** The full ID of a session to resume, in place of a new one. */
      resume?: string
      /** Start an incognito session of this kind, in place of an ordinary one. */
      incognito?: IncognitoKind
      /** A conversation to attach to the new session, as `--attach` reads it: an instance, the kind and a full session ID. */
      attach?: string
      /** The folder to start in: the one the attached conversation ran in. Without it, the folder `mclaude` was typed in. */
      folder?: string
    }
  | { kind: 'quit' }

/**
 * What the first screen is told when it is home: the place `mclaude` alone
 * opens, and the place a session started from it comes back to.
 */
export interface HomeContext {
  /** The instance to put the pointer on: the one the last session ran in. */
  focus?: string
  /** True when a session has just ended. */
  ended?: boolean
  /**
   * The background sessions the last launch left running, by the ID Claude
   * Code lists them with. `claude` came back, and the session did not end.
   */
  background?: string[]
  /** The kind of incognito session it was, if it was one: it may be gone by now. */
  incognito?: IncognitoKind
  /** Why the last choice started nothing, or how its session went wrong. */
  problem?: string
}

/** A question with a few answers, drawn like Claude Code's own. */
export interface ChoiceQuestion {
  title: string
  subtitle: readonly string[]
  /** The first option is where the pointer starts, and what Esc gives. */
  options: readonly { key: string; label: string; description?: string }[]
}

/** The words after `mclaude` that run a screen helper, followed by the screen's name. */
export const SCREEN_COMMAND = ['internal', 'screen'] as const

/**
 * Asks which instance a command that was typed should run in, and returns the
 * answer. The command says what starts, so the answer is an instance and no more.
 */
export async function openScreen(
  launchArgs: readonly string[],
  shell: Env,
  cwd: string,
): Promise<ScreenChoice> {
  const choice = readChoice(await runHelper(['instances', ...launchArgs], shell, cwd))
  return choice.kind === 'launch' ? { kind: 'launch', instance: choice.instance } : choice
}

/** Shows the first screen as home, and returns what the user wants to start. */
export async function openHome(
  context: HomeContext,
  shell: Env,
  cwd: string,
): Promise<ScreenChoice> {
  const contextFile = join(runFolder(shell), handoffName('home', process.pid))
  writeFileSync(contextFile, JSON.stringify(context), { mode: 0o600 })
  try {
    return readChoice(await runHelper(['home', contextFile], shell, cwd))
  } finally {
    rmSync(contextFile, { force: true })
  }
}

/** What the launcher told the first screen. A file that cannot be read tells it nothing. */
export function readHomeContext(file: string | undefined): HomeContext {
  try {
    const raw = JSON.parse(readFileSync(file ?? '', 'utf8')) as Record<string, unknown>
    return {
      ...(typeof raw.focus === 'string' ? { focus: raw.focus } : {}),
      ...(raw.ended === true ? { ended: true } : {}),
      // The IDs of background sessions, taken only in the shape of one.
      ...(Array.isArray(raw.background)
        ? {
            background: (raw.background as unknown[]).filter(
              (id): id is string => typeof id === 'string' && isJobId(id),
            ),
          }
        : {}),
      ...(raw.incognito === 'login' || raw.incognito === 'separate'
        ? { incognito: raw.incognito }
        : {}),
      ...(typeof raw.problem === 'string' ? { problem: raw.problem } : {}),
    }
  } catch {
    return {}
  }
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A conversation as the library names it: `<instance>/transcript/<full session ID>`. */
const CONVERSATION =
  /^[^/\s-][^/\s]*\/(transcript|conversation)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** True for text with no character that could do something to a terminal or end a line. */
const isPlain = (text: string) =>
  text.length > 0 && [...text].every((character) => character >= ' ' && character !== '\u007f')

/** What a screen wrote, taken as an answer only where it has the shape of one. */
export function readChoice(result: unknown): ScreenChoice {
  if (typeof result !== 'object' || result === null) return { kind: 'quit' }
  const answer = result as Record<string, unknown>
  if (answer.kind !== 'launch' || typeof answer.instance !== 'string') return { kind: 'quit' }
  return {
    kind: 'launch',
    instance: answer.instance,
    ...(typeof answer.resume === 'string' && SESSION_ID.test(answer.resume)
      ? { resume: answer.resume }
      : {}),
    ...(INCOGNITO_KINDS.includes(answer.incognito as IncognitoKind)
      ? { incognito: answer.incognito as IncognitoKind }
      : {}),
    ...(typeof answer.attach === 'string' && CONVERSATION.test(answer.attach)
      ? { attach: answer.attach }
      : {}),
    // A folder is taken only as a full path. The launcher still looks whether it is there.
    ...(typeof answer.folder === 'string' && isAbsolute(answer.folder) && isPlain(answer.folder)
      ? { folder: answer.folder }
      : {}),
  }
}

/**
 * Asks one question and returns the key of the answer. Esc gives the first
 * option. Null means there was no answer at all: the screen was cut off.
 */
export async function askChoice(
  question: ChoiceQuestion,
  shell: Env,
  cwd: string,
): Promise<string | null> {
  const folder = runFolder(shell)
  const questionFile = join(folder, handoffName('question', process.pid))
  writeFileSync(questionFile, JSON.stringify(question), { mode: 0o600 })
  try {
    const result = (await runHelper(['choice', questionFile], shell, cwd)) as {
      key?: unknown
    } | null
    const key = typeof result?.key === 'string' ? result.key : undefined
    return question.options.some((option) => option.key === key) ? (key as string) : null
  } finally {
    rmSync(questionFile, { force: true })
  }
}

function runFolder(shell: Env): string {
  const folder = join(mclaudeHome(shell), 'run')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  return folder
}

/** Runs a screen in a helper process and returns what it wrote as its result, or null. */
async function runHelper(words: readonly string[], shell: Env, cwd: string): Promise<unknown> {
  const resultFile = join(runFolder(shell), handoffName('screen', process.pid))
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(shell)) {
    // DEV=true would switch on the screen library's developer tools.
    if (value !== undefined && name !== 'DEV') env[name] = value
  }
  const [screen, ...rest] = words
  const child = Bun.spawn(
    [...selfCommand(), ...SCREEN_COMMAND, screen as string, resultFile, ...rest],
    { cwd, env, stdio: ['inherit', 'inherit', 'inherit'] },
  )
  // Ctrl+C belongs to the screen while it is up. The launcher only waits.
  const ignore = () => {}
  process.on('SIGINT', ignore)
  try {
    await child.exited
    return JSON.parse(readFileSync(resultFile, 'utf8'))
  } catch {
    return null
  } finally {
    process.off('SIGINT', ignore)
    rmSync(resultFile, { force: true })
  }
}
