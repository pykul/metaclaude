// Archiving a transcript, and warning before Claude Code deletes one.
//
// Claude Code deletes transcripts older than `cleanupPeriodDays`, 30 unless
// the instance's settings say otherwise. An archived transcript is a copy in
// mclaude's own folder, which that cleanup never reaches. The copy is a
// clone where the disk can make one, as APFS can, so it takes no extra
// space. It is never placed inside an instance: a second copy of a
// transcript inside one config folder would break resume by ID.
// https://code.claude.com/docs/en/sessions.md

import { constants, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { UserError } from '../errors.ts'
import type { Instance } from '../instances/config.ts'
import { archivePath } from './list.ts'
import type { Asset } from './types.ts'

const DEFAULT_RETENTION_DAYS = 30
const WARN_DAYS_BEFORE = 7
const DAY_MS = 24 * 60 * 60 * 1000

/** Copies a transcript and its session folder into the archive. Returns where the copy is. */
export function archiveTranscript(home: string, asset: Asset): string {
  if (asset.ref.kind !== 'transcript') throw new UserError('Only a conversation can be archived.')
  if (asset.archived) return asset.path
  const project = basename(dirname(asset.path))
  const target = archivePath(home, asset.ref.instance, project, asset.ref.name)
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  // Asks for a clone. Where the disk cannot make one, this is a plain copy.
  copyFileSync(asset.path, target, constants.COPYFILE_FICLONE)
  const sessionFolder = asset.path.slice(0, -'.jsonl'.length)
  if (existsSync(sessionFolder)) {
    cpSync(sessionFolder, target.slice(0, -'.jsonl'.length), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
    })
  }
  return target
}

export function isArchived(home: string, asset: Asset): boolean {
  if (asset.archived) return true
  const project = basename(dirname(asset.path))
  return existsSync(archivePath(home, asset.ref.instance, project, asset.ref.name))
}

/**
 * How many days Claude Code keeps a transcript in this instance. Read from
 * the instance's own settings file. Managed settings can set another value,
 * which mclaude cannot see from here, so this is the instance's own answer.
 */
export function retentionDays(instance: Instance): number {
  try {
    const settings = JSON.parse(
      readFileSync(join(instance.configDir, 'settings.json'), 'utf8'),
    ) as {
      cleanupPeriodDays?: unknown
    }
    const days = settings.cleanupPeriodDays
    return typeof days === 'number' && days >= 1 ? days : DEFAULT_RETENTION_DAYS
  } catch {
    return DEFAULT_RETENTION_DAYS
  }
}

/** A warning when a transcript is within a week of being deleted, or null. */
export function retentionWarning(asset: Asset, days: number, now: Date): string | null {
  if (asset.ref.kind !== 'transcript' || asset.archived) return null
  const left = Math.ceil(days - (now.getTime() - asset.modified) / DAY_MS)
  if (left > WARN_DAYS_BEFORE) return null
  return left <= 0
    ? 'Claude Code may delete it at any time. Archive it to keep it.'
    : `Claude Code deletes it in about ${left} day${left === 1 ? '' : 's'}. Archive it to keep it.`
}
