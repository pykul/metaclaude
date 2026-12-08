// The sessions of every instance, found by listing transcript files.
//
// A transcript is `<config folder>/projects/<project>/<session-id>.jsonl`.
// Listing needs no parsing: the file name is the session ID.

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Instance } from '../instances/config.ts'
import { folderKey, isInside } from '../paths.ts'

export interface SessionFile {
  /** The name of the instance that owns the session. */
  instance: string
  sessionId: string
  /** The project folder's name under `projects/`. */
  project: string
  path: string
  /** Last change of the file, in milliseconds. */
  modified: number
  size: number
}

const TRANSCRIPT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i

/** Lists the transcripts of one instance. A missing or unreadable folder gives none. */
export function listSessionFiles(instance: Instance): SessionFile[] {
  const projects = join(instance.configDir, 'projects')
  const files: SessionFile[] = []
  for (const project of entries(projects)) {
    const folder = join(projects, project)
    for (const name of entries(folder)) {
      const match = TRANSCRIPT.exec(name)
      if (!match) continue
      const path = join(folder, name)
      try {
        const stat = statSync(path)
        if (!stat.isFile()) continue
        files.push({
          instance: instance.name,
          sessionId: (match[1] as string).toLowerCase(),
          project,
          path,
          modified: stat.mtimeMs,
          size: stat.size,
        })
      } catch {
        // The file went away between the listing and the stat. Leave it out.
      }
    }
  }
  return files
}

/** Lists the transcripts of several instances, newest first. */
export function listAllSessionFiles(instances: readonly Instance[]): SessionFile[] {
  return instances.flatMap(listSessionFiles).sort((a, b) => b.modified - a.modified)
}

function entries(folder: string): string[] {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}

const HEX_AND_DASHES = /^[0-9a-f-]+$/i
const MIN_SHORT_ID = 4
const FULL_ID_DIGITS = 32

/**
 * True when text can be the start of a session ID: hexadecimal digits, with
 * or without the dashes, at least four of them. Shorter text is taken as a name.
 */
export function isShortId(text: string): boolean {
  if (!HEX_AND_DASHES.test(text)) return false
  const digits = digitsOf(text).length
  return digits >= MIN_SHORT_ID && digits <= FULL_ID_DIGITS
}

/** The sessions whose ID starts with `prefix`. Dashes are ignored on both sides. */
export function matchShortId(files: readonly SessionFile[], prefix: string): SessionFile[] {
  const wanted = digitsOf(prefix)
  return files.filter((file) => digitsOf(file.sessionId).startsWith(wanted))
}

function digitsOf(text: string): string {
  return text.replaceAll('-', '').toLowerCase()
}

/** The first eight characters of a session ID, which is how lists show it. */
export function shortId(sessionId: string): string {
  return sessionId.slice(0, 8)
}

/** The instance whose config folder holds `path`, if any. */
export function ownerOfPath(instances: readonly Instance[], path: string): Instance | undefined {
  const real = folderKey(path)
  return instances.find((instance) => isInside(real, folderKey(instance.configDir)))
}
