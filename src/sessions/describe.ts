// Sessions as rows of a plain list: short ID, instance, last activity, name, folder.

import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Env } from '../paths.ts'
import { tildePath } from '../paths.ts'
import { clip, formatTable, formatTime } from '../table.ts'
import { type SessionSummary, summarizeTranscript } from '../transcript/index.ts'
import { type SessionFile, shortId } from './index.ts'

export interface DescribedSession {
  file: SessionFile
  /** Missing when the transcript could not be read. */
  summary?: SessionSummary
}

const READ_AT_ONCE = 8
// The number in the name goes up when a summary holds something new, so that
// no summary in another format is used: every transcript is read once more.
// When the cache is saved, every other file in its folder that is named like
// a cache goes, so a change of the number cleans up after itself.
const CACHE_FOLDER = 'cache'
const CACHE_NAME = 'sessions-3.json'
const CACHE_FILE = join(CACHE_FOLDER, CACHE_NAME)
/** A cache's name in any format: `sessions.json` or `sessions-<number>.json`. */
const ANY_CACHE_NAME = /^sessions(?:-\d+)?\.json$/
const CACHE_ENTRIES = 3000

/**
 * Reads the transcripts behind a list of session files, a few at a time, and
 * keeps the order of the list. An unreadable transcript keeps its row.
 *
 * With `home`, what a transcript said is remembered in mclaude's folder under
 * the file's path, change time and size, so a transcript that has not changed
 * is not read again. Reading one of several hundred megabytes takes a moment,
 * and the pane and the hook ask often.
 */
export async function describeSessions(
  files: readonly SessionFile[],
  home?: string,
): Promise<DescribedSession[]> {
  const cache = home ? loadCache(home) : {}
  let learned = false
  const described: DescribedSession[] = files.map((file) => {
    const known = cache[cacheKey(file)]
    return known ? { file, summary: known } : { file }
  })
  let next = 0
  const worker = async () => {
    for (let index = next++; index < described.length; index = next++) {
      const item = described[index] as DescribedSession
      if (item.summary) continue
      try {
        item.summary = await summarizeTranscript(item.file.path)
        cache[cacheKey(item.file)] = item.summary
        learned = true
      } catch {
        // Leave the row without a summary.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, described.length) }, worker))
  if (home && learned) saveCache(home, cache)
  return described
}

function cacheKey(file: SessionFile): string {
  return `${file.path}|${file.modified}|${file.size}`
}

function loadCache(home: string): Record<string, SessionSummary> {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(home, CACHE_FILE), 'utf8'))
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, SessionSummary>) : {}
  } catch {
    return {}
  }
}

function saveCache(home: string, cache: Record<string, SessionSummary>): void {
  try {
    // The newest entries are kept. An entry for a changed file is never asked for again.
    const entries = Object.entries(cache).slice(-CACHE_ENTRIES)
    const path = join(home, CACHE_FILE)
    mkdirSync(join(home, CACHE_FOLDER), { recursive: true, mode: 0o700 })
    const draft = `${path}.${randomBytes(6).toString('hex')}.tmp`
    writeFileSync(draft, JSON.stringify(Object.fromEntries(entries)), { mode: 0o600, flag: 'wx' })
    renameSync(draft, path)
    for (const name of readdirSync(join(home, CACHE_FOLDER))) {
      if (ANY_CACHE_NAME.test(name) && name !== CACHE_NAME) {
        rmSync(join(home, CACHE_FOLDER, name), { force: true })
      }
    }
  } catch {
    // The cache only saves time.
  }
}

/**
 * True for an earlier copy of a conversation that is also in the list. A
 * conversation that was sent to the background goes on under a new session
 * ID, and its transcript until then stays where it was, with the same name.
 * Listed, the two look like one conversation twice, and resuming the earlier
 * one would open the conversation as it was before it moved. When the session
 * it went on in is gone, the earlier copy is all there is, and it stays.
 *
 * A transcript in which something was said after the move is no copy. The
 * person came back to it and went on, so there are two conversations now, and
 * this one may well be the one they are in: leaving it out would hide it and
 * offer the other.
 */
export function isEarlierCopy(session: DescribedSession, sessionIds: ReadonlySet<string>): boolean {
  const next = session.summary?.continuedIn
  return next !== undefined && next !== session.file.sessionId && sessionIds.has(next)
}

const LABEL_WIDTH = 48

export function sessionTable(sessions: readonly DescribedSession[], env: Env): string[] {
  const rows = [['ID', 'INSTANCE', 'LAST ACTIVE', 'NAME', 'FOLDER']]
  for (const { file, summary } of sessions) {
    const last = summary?.lastActiveAt ? new Date(summary.lastActiveAt) : new Date(file.modified)
    rows.push([
      shortId(file.sessionId),
      file.instance,
      formatTime(last),
      clip(summary?.label || '(no name)', LABEL_WIDTH),
      summary?.cwd ? tildePath(summary.cwd, env) : file.project,
    ])
  }
  return formatTable(rows)
}
