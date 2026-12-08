// The sessions a person may want to go back to, newest first, a page at a
// time: what the first screen's "Resume a session" lists.

import { existsSync } from 'node:fs'
import { type Env, tildePath } from '../paths.ts'
import { describeSessions, isEarlierCopy } from './describe.ts'
import type { SessionFile } from './index.ts'

export interface RecentSession {
  sessionId: string
  instance: string
  /** The name the user gave it, else its generated title, else the first thing said. */
  label: string
  /** The folder it ran in, as the user would type it. Empty when none is recorded. */
  folder: string
  /** True when that folder is no longer there, so a resume starts somewhere else. */
  folderGone: boolean
  /** The branch it was last on, and the size of its transcript: what tells two of one name apart. */
  branch: string
  size: number
  /**
   * When its transcript was last written to, in milliseconds. This is what the
   * list is ordered by, so the session someone has just left is on top even
   * when nothing was said in it this time.
   */
  lastActive: number
}

export interface RecentPage {
  rows: RecentSession[]
  /** Where the next page starts in the list of files. Null when this was the last. */
  next: number | null
}

/**
 * Reads the next sessions from `from` on, until `count` of them are worth
 * showing or the files run out. A session in which nothing was said, and that
 * was given no name, has nothing to go back to and is left out. So is the
 * earlier copy of a conversation that went on under another session ID.
 *
 * @param files every session file, newest first
 * @param home mclaude's folder, where what a transcript said is remembered
 */
export async function recentSessions(
  files: readonly SessionFile[],
  from: number,
  count: number,
  home: string,
  env: Env,
): Promise<RecentPage> {
  const rows: RecentSession[] = []
  const sessionIds = new Set(files.map((file) => file.sessionId))
  let at = Math.max(0, from)
  while (rows.length < count && at < files.length) {
    const batch = files.slice(at, at + count)
    at += batch.length
    for (const described of await describeSessions(batch, home)) {
      const { file, summary } = described
      if (summary && summary.prompts === 0 && !summary.customTitle) continue
      // The conversation went on under another ID, which is in the list too.
      if (isEarlierCopy(described, sessionIds)) continue
      const folder = summary?.cwd
      rows.push({
        sessionId: file.sessionId,
        instance: file.instance,
        label: summary?.label || '(no name)',
        folder: folder ? tildePath(folder, env) : '',
        folderGone: folder !== undefined && !existsSync(folder),
        branch: summary?.gitBranch ?? '',
        size: file.size,
        lastActive: file.modified,
      })
    }
  }
  return { rows, next: at < files.length ? at : null }
}
