// Working out what `--resume <value>` points at.
//
// Claude Code resumes by full session ID, by name or by transcript path, and
// only inside one config folder. mclaude adds two things: a short ID is
// enough, and the instance need not be named, because the one that holds the
// session is found.

import type { Instance } from '../instances/config.ts'
import { absolutePath, type Env } from '../paths.ts'
import {
  isShortId,
  listAllSessionFiles,
  matchShortId,
  ownerOfPath,
  type SessionFile,
} from './index.ts'

export type ResumeTarget =
  /** The value is the start of exactly one session ID. */
  | { kind: 'session'; instance: Instance; file: SessionFile }
  /** The value is the start of several session IDs. */
  | { kind: 'ambiguous'; matches: SessionFile[] }
  /** The named instance has no such session, and another instance does. */
  | { kind: 'elsewhere'; matches: SessionFile[] }
  /** The value is a transcript path inside an instance's config folder. */
  | { kind: 'path'; instance: Instance }
  /** Anything else: a session name, which Claude Code resolves itself. */
  | { kind: 'name' }

/**
 * @param named the instance the user named, if any. The search then stays inside it.
 * @param where the shell and folder the command was typed in, for a relative transcript path.
 */
export function resolveResume(
  value: string,
  instances: readonly Instance[],
  named?: Instance,
  where: { env: Env; cwd: string } = { env: process.env, cwd: process.cwd() },
): ResumeTarget {
  if (value.endsWith('.jsonl')) {
    if (named) return { kind: 'name' }
    const owner = ownerOfPath(instances, absolutePath(value, where.env, where.cwd))
    return owner ? { kind: 'path', instance: owner } : { kind: 'name' }
  }
  if (!isShortId(value)) return { kind: 'name' }

  const scope = named ? [named] : instances
  const matches = matchShortId(listAllSessionFiles(scope), value)
  if (matches.length === 1) {
    const file = matches[0] as SessionFile
    const instance = instances.find((candidate) => candidate.name === file.instance) as Instance
    return { kind: 'session', instance, file }
  }
  if (matches.length > 1) return { kind: 'ambiguous', matches }

  if (named) {
    const others = instances.filter((instance) => instance.name !== named.name)
    const elsewhere = matchShortId(listAllSessionFiles(others), value)
    if (elsewhere.length > 0) return { kind: 'elsewhere', matches: elsewhere }
  }
  return { kind: 'name' }
}
