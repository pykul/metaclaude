// A session can outlive its terminal. `/background`, a left arrow on an empty
// prompt and `/fork` move a conversation, or a copy of it, to a session that
// Claude Code's supervisor runs, and `claude` returns to the launcher while
// that session goes on. What the launch staged must then stay.
//
// Whether a launch still has such a session is Claude Code's to say. Three
// things it documents are used, and nothing else:
//
// - `claude agents --json --all` lists an instance's sessions: "the supported
//   way to read session state from outside Claude Code". A background session
//   has an `id`, and stays on the list, done or stopped, until it is removed.
// - Every background session has `CLAUDE_JOB_DIR` set to its folder under
//   `jobs/`, whose name is that `id`. A hook runs with Claude Code's
//   environment, so the plugin's hook notes the ID under its launch.
// - A session started by running `claude` is tied to its terminal and ends
//   with it, unless it was sent to the background.
//
// https://code.claude.com/docs/en/agent-view.md
// https://code.claude.com/docs/en/hooks.md

import { ATTACH_COMMAND, LIST_SESSIONS_ARGS } from '../claude.ts'
import { type Config, findInstance, type Instance } from '../instances/config.ts'
import { COMMAND } from '../names.ts'
import type { Env } from '../paths.ts'
import { cleanEnvironment } from './env.ts'
import { isJobId, type LaunchRecord, launchOfSession, loadLaunch, recordJobs } from './launches.ts'
import { captureClaude, findClaude } from './run.ts'

/** A session, as Claude Code lists it. */
export interface BackgroundSession {
  /** `background` for one the supervisor runs. `interactive` for one in a terminal. */
  kind: 'background' | 'interactive'
  /** The ID a background session is attached, stopped and removed with. Empty for one in a terminal. */
  id: string
  /** The session it runs now. `/clear` gives it a new one, and the `id` stays. */
  sessionId: string
  cwd: string
  /** When it started, in milliseconds. */
  startedAt: number
}

/**
 * The sessions of an instance that Claude Code lists, or null when it cannot
 * say: it is not installed, agent view is switched off, or the answer is not
 * a list.
 */
export type ListBackground = (instance: Instance) => Promise<BackgroundSession[] | null>

const LIST_TIMEOUT_MS = 10_000

/** Reads what `claude agents --json` printed. Null when it is not a list of sessions. */
export function parseSessions(text: string): BackgroundSession[] | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!Array.isArray(raw)) return null
  const sessions: BackgroundSession[] = []
  for (const entry of raw as Record<string, unknown>[]) {
    if (typeof entry !== 'object' || entry === null) continue
    // A session in a terminal is on the list too, without an ID to attach it by.
    const background = entry.kind === 'background'
    if (background && (typeof entry.id !== 'string' || !isJobId(entry.id))) continue
    if (!background && entry.kind !== 'interactive') continue
    sessions.push({
      kind: background ? 'background' : 'interactive',
      id: background ? (entry.id as string) : '',
      sessionId: typeof entry.sessionId === 'string' ? entry.sessionId : '',
      cwd: typeof entry.cwd === 'string' ? entry.cwd : '',
      startedAt: typeof entry.startedAt === 'number' ? entry.startedAt : 0,
    })
  }
  return sessions
}

/**
 * Asks Claude Code, in each instance's own environment. An instance is asked
 * once for the life of the function that is returned.
 */
export function listBackgroundWith(shell: Env, cwd: string): ListBackground {
  const asked = new Map<string, Promise<BackgroundSession[] | null>>()
  const ask = async (instance: Instance): Promise<BackgroundSession[] | null> => {
    try {
      const result = await captureClaude(
        {
          claude: findClaude(shell, cwd),
          args: [...LIST_SESSIONS_ARGS],
          env: cleanEnvironment(shell, instance).env,
          cwd,
        },
        LIST_TIMEOUT_MS,
      )
      return result.code === 0 && !result.timedOut ? parseSessions(result.stdout) : null
    } catch {
      return null
    }
  }
  return (instance) => {
    const known = asked.get(instance.name)
    if (known) return known
    const answer = ask(instance)
    asked.set(instance.name, answer)
    return answer
  }
}

/** The background sessions on a list that belong to a launch: by the ID its hook noted, or by a session it had. */
function ownSessions(record: LaunchRecord, listed: readonly BackgroundSession[]) {
  return listed.filter(
    (session) =>
      session.kind === 'background' &&
      (record.jobs.includes(session.id) || record.sessions.includes(session.sessionId)),
  )
}

/** A launch that never had a launcher is kept this long when Claude Code cannot say whether its session runs. */
const STANDALONE_KEPT_MS = 2 * 24 * 60 * 60 * 1000

/**
 * The background sessions a launch still has.
 *
 * `unknown` means Claude Code could not say, and the launch had a background
 * session when it was last seen. It is then taken as running: nothing is
 * removed under a session that may still be there. A launch that never had
 * one ended with its terminal, whatever Claude Code can say now.
 */
export async function backgroundOf(
  config: Config,
  record: LaunchRecord,
  list: ListBackground,
): Promise<BackgroundSession[] | 'unknown'> {
  const instance = findInstance(config, record.instance)
  const listed = instance ? await list(instance) : null
  if (listed === null) return record.jobs.length > 0 ? 'unknown' : []
  return ownSessions(record, listed)
}

/**
 * True when a launch may still have a session. For the sweep and for uninstall.
 *
 * A launch with a launcher is asked about its background sessions. One that
 * never had a launcher, because plain `claude` loaded the plugin, has only
 * Claude Code's list to go by: it lives while any of its sessions is listed,
 * in a terminal or in the background. When Claude Code cannot say, such a
 * launch is kept for two days and then let go, so that an instance with agent
 * view switched off does not keep every folder for ever.
 */
export async function mayStillRun(
  config: Config,
  record: LaunchRecord,
  list: ListBackground,
  now = Date.now(),
): Promise<boolean> {
  if (record.standalone) {
    const instance = findInstance(config, record.instance)
    const listed = instance ? await list(instance) : null
    if (listed === null) {
      return record.jobs.length > 0 || now - Date.parse(record.createdAt) < STANDALONE_KEPT_MS
    }
    return listed.some(
      (session) =>
        record.sessions.includes(session.sessionId) ||
        (session.kind === 'background' && record.jobs.includes(session.id)),
    )
  }
  const sessions = await backgroundOf(config, record, list)
  return sessions === 'unknown' || sessions.length > 0
}

/**
 * What to say when `claude` returned and the session runs on. Claude Code's
 * own hint, `claude attach <id>`, only finds a session of the default folder,
 * so the line gives the command that reaches this instance.
 */
export function backgroundLine(instance: string, jobs: readonly string[]): string {
  const [first, ...more] = jobs
  const others =
    more.length === 0
      ? ''
      : ` ${more.length} more ${more.length === 1 ? 'runs' : 'run'} there too: ${COMMAND} ${instance} agents`
  return `The session is running in the background. Step back in with: ${COMMAND} ${instance} ${ATTACH_COMMAND} ${first}.${others}`
}

/** How long the launcher waits for the plugin's hook to claim a background session it has just seen. */
const CLAIM_MS = 3000
const CLAIM_STEP_MS = 150

/**
 * What a launch left running when `claude` returned to the launcher.
 *
 * The hook of a background session notes it under the launch as that session
 * starts, a second before `claude` returned (observed on v2.1.337). Nothing
 * promises that order. So a background session that started in the launch's
 * folder while the launch ran, and that no other launch has, is waited for a
 * moment. Where the instance runs no hook, there
 * is nobody to claim it, and it is taken as the launch's own.
 *
 * @param hooks true when the plugin's hook runs in this instance
 * @returns the sessions, or `unknown` when Claude Code cannot say and the launch had one
 */
export async function leftRunning(
  home: string,
  config: Config,
  launch: string,
  list: ListBackground,
  hooks: boolean,
  wait: (ms: number) => Promise<unknown> = (ms) => Bun.sleep(ms),
): Promise<BackgroundSession[] | 'unknown'> {
  const record = loadLaunch(home, launch)
  if (!record) return []
  const instance = findInstance(config, record.instance)
  const listed = instance ? await list(instance) : null
  if (listed === null) return record.jobs.length > 0 ? 'unknown' : []

  let own = ownSessions(record, listed)
  if (own.length === 0) {
    const started = Date.parse(record.createdAt)
    const unclaimed = listed.filter((session) => {
      if (session.kind !== 'background') return false
      if (!record.cwd || session.cwd !== record.cwd) return false
      if (!(session.startedAt >= started)) return false
      const other = session.sessionId ? launchOfSession(home, session.sessionId) : undefined
      return other === undefined
    })
    if (unclaimed.length > 0 && hooks) {
      for (let waited = 0; waited < CLAIM_MS && own.length === 0; waited += CLAIM_STEP_MS) {
        await wait(CLAIM_STEP_MS)
        const now = loadLaunch(home, launch)
        if (now) own = ownSessions(now, listed)
      }
    } else if (unclaimed.length > 0) {
      own = unclaimed
    }
  }
  // From here on the launch is known to have these, also to a sweep that cannot ask.
  recordJobs(
    home,
    launch,
    own.map((session) => session.id),
  )
  return own
}
