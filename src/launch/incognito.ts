// Incognito sessions of the separate kind, which run in a folder of their own.
//
// A login belongs to its config folder, so a fresh folder per session would
// ask for a login every time. Each instance has one fixed incognito folder in
// mclaude's own folder, with a login of its own. A session there starts with
// no pins and no memory. When it ends, it is discarded or its transcript is
// saved under the instance, as the person chooses, and the folder's session
// data is wiped either way. The login and the answers to Claude Code's
// first-run questions stay, so the next incognito session starts without them.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { UserError } from '../errors.ts'
import type { Instance } from '../instances/config.ts'

/** What survives a wipe: the stored login and Claude Code's own state file. */
const KEPT = new Set(['.credentials.json', '.claude.json'])

const TRANSCRIPT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i

export function incognitoFolder(home: string, instance: string): string {
  return join(home, 'incognito', instance)
}

/**
 * Makes the folder ready for a session and takes its lock. Each instance has
 * one incognito folder, and the end of a session wipes it, so a second
 * session at the same time would lose its data to the first one's exit.
 * What an earlier session left behind, because its launcher was killed, is
 * wiped here.
 *
 * @returns a function that gives the lock back
 */
export function prepareIncognito(
  home: string,
  instance: Instance,
  isAlive: (pid: number) => boolean,
): () => void {
  const folder = incognitoFolder(home, instance.name)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const lock = `${folder}.lock`
  let holder = 0
  try {
    holder = Number.parseInt(readFileSync(lock, 'utf8'), 10)
  } catch {
    // No lock.
  }
  if (holder > 0 && holder !== process.pid && isAlive(holder)) {
    throw new UserError(
      `An incognito session of "${instance.name}" is already running. An instance has one incognito folder, so only one such session at a time.`,
    )
  }
  writeFileSync(lock, String(process.pid), { mode: 0o600 })
  wipeIncognito(folder)
  return () => rmSync(lock, { force: true })
}

export interface IncognitoSession {
  sessionId: string
  /** The project folder's name under `projects/`. */
  project: string
  path: string
  size: number
}

/** The transcripts an incognito folder holds. After a session, these are that session's. */
export function incognitoSessions(folder: string): IncognitoSession[] {
  const projects = join(folder, 'projects')
  const found: IncognitoSession[] = []
  for (const project of listing(projects)) {
    for (const name of listing(join(projects, project))) {
      const match = TRANSCRIPT.exec(name)
      if (!match) continue
      const path = join(projects, project, name)
      try {
        found.push({ sessionId: match[1] as string, project, path, size: statSync(path).size })
      } catch {
        // Gone in the meantime.
      }
    }
  }
  return found
}

/**
 * Moves the transcripts of an incognito folder under the instance, each with
 * its session folder. They are moved, not copied: a second copy of a
 * transcript inside one config folder would break resume by ID.
 */
export function saveIncognitoSessions(folder: string, instance: Instance): IncognitoSession[] {
  const saved: IncognitoSession[] = []
  for (const session of incognitoSessions(folder)) {
    const target = join(instance.configDir, 'projects', session.project)
    const transcript = join(target, `${session.sessionId}.jsonl`)
    if (existsSync(transcript)) continue
    mkdirSync(target, { recursive: true })
    move(session.path, transcript)
    const sessionFolder = session.path.slice(0, -'.jsonl'.length)
    if (existsSync(sessionFolder)) move(sessionFolder, join(target, session.sessionId))
    saved.push({ ...session, path: transcript })
  }
  return saved
}

/** Removes everything a session left in the incognito folder, and keeps the login. */
export function wipeIncognito(folder: string): void {
  for (const name of listing(folder)) {
    if (KEPT.has(name)) continue
    rmSync(join(folder, name), { recursive: true, force: true })
  }
}

/** Moves a file or folder, also across disks, where a plain rename fails. */
function move(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    cpSync(from, to, { recursive: true })
    rmSync(from, { recursive: true, force: true })
  }
}

function listing(folder: string): string[] {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}
