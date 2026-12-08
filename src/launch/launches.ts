// A launch is one start of `claude` by mclaude. Attachments belong to the
// launch, not to a session ID, because one launch sees several session IDs:
// `/clear`, a branch and a fork each start a new one.
//
// `<mclaude folder>/launches/<launch>.json` holds a launch. A small file per
// session, `sessions/<session-id>`, names the launch a session belongs to, so
// a resume can find the attachments that session had.
//
// What a launch staged, in `run/<launch>/`, lives as long as its session
// does. A session ends with its terminal, unless it was sent to the
// background: then it runs on under Claude Code's supervisor, and the folder
// stays until Claude Code no longer lists that session. `background.ts` asks.

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AssetRef } from '../assets/types.ts'
import { ASSET_KINDS } from '../assets/types.ts'

export interface Attached {
  asset: AssetRef
  /** What Claude should use it for, in a few words. May be empty. */
  useFor: string
}

export interface LaunchRecord {
  id: string
  instance: string
  incognito: boolean
  /** The launcher's process, so a later launch can tell that this one is over. */
  pid: number
  createdAt: string
  /** What was attached for this launch only. Pins are not listed here. */
  attached: Attached[]
  /** The session IDs seen under this launch, oldest first. */
  sessions: string[]
  /**
   * The background sessions seen under this launch, by the ID Claude Code
   * lists them with. The plugin's hook adds one when it runs inside such a
   * session. Empty for a launch whose session never left its terminal.
   */
  jobs: string[]
  /** The folder the session was started in. */
  cwd: string
  /**
   * True for a session that Metaclaude did not start: plain `claude`, in an
   * instance where Metaclaude's plugin is installed. It has no launcher,
   * so `pid` is the session's own process, or 0 when that could not be told,
   * and it reaches the items of its own instance only.
   */
  standalone: boolean
}

const LAUNCH_ID = /^[a-f0-9]{16}$/

/**
 * The launch of a session that Metaclaude did not start. It is worked out
 * from the session's ID, so the plugin's two hooks and its mod, which all
 * start at the same moment, name the same launch without agreeing on it first.
 */
export function standaloneLaunchId(sessionId: string): string {
  return createHash('sha256').update(`standalone ${sessionId}`).digest('hex').slice(0, 16)
}
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** The ID of a background session: the name of its folder under `jobs/`. */
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/

export function isJobId(text: string): boolean {
  return JOB_ID.test(text)
}

export function newLaunchId(): string {
  return randomBytes(8).toString('hex')
}

export function newSessionId(): string {
  return randomUUID()
}

export function isLaunchId(text: string): boolean {
  return LAUNCH_ID.test(text)
}

/** The folder that holds what one launch staged. It is removed when the launch ends. */
export function runFolder(home: string, launch: string): string {
  return join(home, 'run', launch)
}

function launchPath(home: string, launch: string): string {
  return join(home, 'launches', `${launch}.json`)
}

export function saveLaunch(home: string, record: LaunchRecord): void {
  const folder = join(home, 'launches')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const path = launchPath(home, record.id)
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  renameSync(temporary, path)
}

/** Reads a launch. Undefined when there is none, or the file cannot be read as one. */
export function loadLaunch(home: string, launch: string): LaunchRecord | undefined {
  if (!isLaunchId(launch)) return undefined
  try {
    const raw = JSON.parse(readFileSync(launchPath(home, launch), 'utf8')) as Partial<LaunchRecord>
    if (typeof raw.instance !== 'string') return undefined
    return {
      id: launch,
      instance: raw.instance,
      incognito: raw.incognito === true,
      pid: typeof raw.pid === 'number' ? raw.pid : 0,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
      attached: Array.isArray(raw.attached) ? raw.attached.flatMap(parseAttached) : [],
      sessions: Array.isArray(raw.sessions)
        ? raw.sessions.filter((id): id is string => typeof id === 'string' && SESSION_ID.test(id))
        : [],
      jobs: Array.isArray(raw.jobs)
        ? raw.jobs.filter((id): id is string => typeof id === 'string' && JOB_ID.test(id))
        : [],
      cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
      standalone: raw.standalone === true,
    }
  } catch {
    return undefined
  }
}

function parseAttached(raw: unknown): Attached[] {
  const item = raw as { asset?: Partial<AssetRef>; useFor?: unknown } | null
  const asset = item?.asset
  if (
    !asset ||
    typeof asset.instance !== 'string' ||
    typeof asset.name !== 'string' ||
    !ASSET_KINDS.includes(asset.kind as never)
  ) {
    return []
  }
  return [
    {
      asset: { kind: asset.kind as AssetRef['kind'], instance: asset.instance, name: asset.name },
      useFor: typeof item?.useFor === 'string' ? item.useFor : '',
    },
  ]
}

/**
 * Notes that a session belongs to a launch. A session that moves to a new
 * launch is updated. `job` is given when the session runs in the background:
 * the ID Claude Code lists it with.
 */
export function recordSession(home: string, launch: string, sessionId: string, job = ''): void {
  if (!SESSION_ID.test(sessionId) || !isLaunchId(launch)) return
  const folder = join(home, 'sessions')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  // In one step, so a hook that reads beside this one finds the old launch or the new, never half a name.
  const path = join(folder, sessionId)
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(temporary, launch, { mode: 0o600, flag: 'wx' })
  renameSync(temporary, path)
  const record = loadLaunch(home, launch)
  if (!record) return
  const isNew = !record.sessions.includes(sessionId)
  const newJob = isJobId(job) && !record.jobs.includes(job)
  if (isNew || newJob) {
    saveLaunch(home, {
      ...record,
      sessions: isNew ? [...record.sessions, sessionId] : record.sessions,
      jobs: newJob ? [...record.jobs, job] : record.jobs,
    })
  }
}

/** Notes background sessions of a launch that the launcher found itself. */
export function recordJobs(home: string, launch: string, jobs: readonly string[]): void {
  const record = loadLaunch(home, launch)
  if (!record) return
  const added = jobs.filter((job) => isJobId(job) && !record.jobs.includes(job))
  if (added.length > 0) saveLaunch(home, { ...record, jobs: [...record.jobs, ...added] })
}

/** The launch a session last belonged to. */
export function launchOfSession(home: string, sessionId: string): LaunchRecord | undefined {
  if (!SESSION_ID.test(sessionId)) return undefined
  try {
    return loadLaunch(home, readFileSync(join(home, 'sessions', sessionId), 'utf8').trim())
  } catch {
    return undefined
  }
}

/**
 * The folder the launcher's screen keeps what it reads in, such as the text
 * of a conversation someone opened. It is named after the screen's process
 * and removed when the screen closes.
 */
export function screenFolder(home: string, pid: number): string {
  return join(home, 'run', `screen-${pid}`)
}

/**
 * The name of a small file that a launcher hands to a screen, or gets its
 * answer in: `home-<pid>-<random>.json`. The launcher removes it when the
 * screen closes. Its process is in the name, so that the file of a launcher
 * that was killed can be told from one that is in use.
 */
export function handoffName(kind: 'home' | 'screen' | 'question', pid: number): string {
  return `${kind}-${pid}-${randomBytes(8).toString('hex')}.json`
}

const HANDOFF = /^(?:home|screen|question)-(\d+)-[a-f0-9]{16}\.json$/

/**
 * Removes what earlier launches left behind in `run/`.
 *
 * A launch's folder holds copies of conversation text, so it should not
 * outlive its session. It goes when the launcher is gone and the launch has
 * no background session any more. `stillRunning` says whether it has one, and
 * is called only for a launch that had one or that never had a launcher.
 * Where Claude Code cannot say, a launch that had a background session is
 * taken as running: nothing is removed under a session that may run.
 *
 * A screen that was killed leaves its folder and its handoff files.
 */
export async function removeStaleRuns(
  home: string,
  isAlive: (pid: number) => boolean,
  stillRunning: (record: LaunchRecord) => Promise<boolean> = async () => true,
): Promise<void> {
  let names: string[]
  try {
    names = readdirSync(join(home, 'run'))
  } catch {
    return
  }
  for (const name of names) {
    const path = join(home, 'run', name)
    // A screen that was killed leaves its folder behind. It holds conversation text.
    const screen = /^screen-(\d+)$/.exec(name)
    if (screen && !isAlive(Number(screen[1]))) {
      rmSync(path, { recursive: true, force: true })
      continue
    }
    const handoff = HANDOFF.exec(name)
    if (handoff) {
      if (!isAlive(Number(handoff[1]))) rmSync(path, { force: true })
      continue
    }
    if (!isLaunchId(name)) continue
    const record = loadLaunch(home, name)
    if (record && record.pid > 0 && isAlive(record.pid)) continue
    // A session without a launcher has no process of Metaclaude's to go by, and
    // one with a background session has outlived its launcher: Claude Code is asked.
    if (record && (record.jobs.length > 0 || record.standalone)) {
      if (await stillRunning(record)) continue
      // Its background sessions are gone, so it is not asked about again.
      if (record.jobs.length > 0) saveLaunch(home, { ...record, jobs: [] })
    }
    rmSync(runFolder(home, name), { recursive: true, force: true })
  }
}

export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // No permission to signal it still means it exists.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Removes a launch's record and the notes of its sessions. Used when an incognito session is discarded. */
export function forgetLaunch(home: string, launch: string): void {
  const record = loadLaunch(home, launch)
  for (const sessionId of record?.sessions ?? []) {
    rmSync(join(home, 'sessions', sessionId), { force: true })
  }
  if (isLaunchId(launch)) rmSync(launchPath(home, launch), { force: true })
}

/**
 * The launches with no launcher that may still have a session: one that had a
 * background session, and one that never had a launcher. Whether the session
 * still runs is Claude Code's to say: see `background.ts`.
 */
export function leftLaunches(home: string, isAlive: (pid: number) => boolean): LaunchRecord[] {
  let names: string[]
  try {
    names = readdirSync(join(home, 'run'))
  } catch {
    return []
  }
  return names
    .filter(isLaunchId)
    .map((name) => loadLaunch(home, name))
    .filter(
      (record): record is LaunchRecord =>
        record !== undefined &&
        (record.jobs.length > 0 || record.standalone) &&
        !(record.pid > 0 && isAlive(record.pid)),
    )
}

/** The launches whose launcher is still running: sessions that are open in a terminal now. */
export function liveLaunches(home: string, isAlive: (pid: number) => boolean): LaunchRecord[] {
  let names: string[]
  try {
    names = readdirSync(join(home, 'run'))
  } catch {
    return []
  }
  return names
    .filter(isLaunchId)
    .map((name) => loadLaunch(home, name))
    .filter(
      (record): record is LaunchRecord =>
        record !== undefined && record.pid > 0 && isAlive(record.pid),
    )
}
