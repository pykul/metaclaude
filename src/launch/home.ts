// Home: what `mclaude` alone does at a terminal. It shows the first screen,
// starts what was chosen there, and shows the screen again when that session
// ends. So leaving a session leads back to Metaclaude, and Esc on the screen
// leads back to the shell.

import { statSync } from 'node:fs'
import { UserError } from '../errors.ts'
import { ATTACH_FLAG, INCOGNITO_FLAG } from '../names.ts'
import type { HomeContext, ScreenChoice } from '../screen.ts'

/** An exit code from here up means a signal ended the session, as in a shell. */
const SIGNAL_CODES = 128

/** How a launch ended: the exit code of `claude`, and the background sessions it left running, by ID. */
export interface LaunchEnd {
  code: number
  background: string[]
}

/** The words a choice on the screen stands for, as they would be typed after `mclaude`. */
export function wordsOf(choice: Extract<ScreenChoice, { kind: 'launch' }>): string[] {
  return [
    choice.instance,
    ...(choice.resume ? [`--resume=${choice.resume}`] : []),
    // Alone, the flag means the instance's own login.
    ...(choice.incognito === 'login' ? [INCOGNITO_FLAG] : []),
    ...(choice.incognito === 'separate' ? [`${INCOGNITO_FLAG}=separate`] : []),
    // "New session with this attached": the same as typing --attach with the conversation.
    ...(choice.attach ? [ATTACH_FLAG, choice.attach] : []),
  ]
}

/**
 * The folder a launch from the screen starts in. A new session with a
 * conversation attached starts where that conversation ran, as a resume does:
 * the screen names that folder, and says so when it is gone. A folder that
 * went since the screen looked is not used either. Every other launch starts
 * in the folder `mclaude` was typed in.
 */
export function startFolder(chosen: string | undefined, typedIn: string): string {
  if (chosen === undefined) return typedIn
  try {
    return statSync(chosen).isDirectory() ? chosen : typedIn
  } catch {
    return typedIn
  }
}

/**
 * @param screen shows the first screen and returns the choice made on it
 * @param launch runs one launch, from the words after `mclaude` to the exit code.
 *   `folder` is where it starts when the screen chose one: the folder an
 *   attached conversation ran in.
 * @param failed called when Claude Code ended with an error, before the first
 *   screen comes back. The screen takes the whole window, so what Claude Code
 *   said would be behind it, and a session that would not start would look
 *   like a crash back to the first screen with no reason given. It lets the
 *   person read the terminal first. False from it means they want to leave.
 * @returns the exit code of `mclaude`
 */
export async function runHome(
  screen: (context: HomeContext) => Promise<ScreenChoice>,
  launch: (words: string[], folder?: string) => Promise<number | LaunchEnd>,
  failed: (code: number) => Promise<boolean> = async () => true,
): Promise<number> {
  let context: HomeContext = {}
  for (;;) {
    const choice = await screen(context)
    if (choice.kind === 'quit') return 0
    try {
      const end = await launch(wordsOf(choice), choice.folder)
      const code = typeof end === 'number' ? end : end.code
      const background = typeof end === 'number' ? [] : end.background
      // A signal ended the session: the terminal is closing, or someone stopped it on purpose.
      if (code >= SIGNAL_CODES) return code
      if (code !== 0 && background.length === 0 && !(await failed(code))) return code
      context =
        background.length > 0
          ? // `claude` is back and the session is not over: the screen says where it is.
            { focus: choice.instance, background }
          : code === 0
            ? {
                focus: choice.instance,
                ended: true,
                ...(choice.incognito ? { incognito: choice.incognito } : {}),
              }
            : {
                focus: choice.instance,
                // The screen has the whole window, so what Claude Code printed is behind it.
                problem: `Claude Code ended with an error (exit code ${code}). Esc leaves Metaclaude and shows what it said.`,
              }
    } catch (error) {
      // A launch that was refused says why on the screen, where the next choice is made.
      if (!(error instanceof UserError)) throw error
      context = { focus: choice.instance, problem: error.message }
    }
  }
}
