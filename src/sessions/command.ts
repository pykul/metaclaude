// `mclaude sessions`: the recent sessions of every instance, in a plain list.

import { UserError } from '../errors.ts'
import type { CommandContext } from '../instances/command.ts'
import { loadConfig, requireInstance } from '../instances/config.ts'
import { COMMAND } from '../names.ts'
import { mclaudeHome } from '../paths.ts'
import { type DescribedSession, describeSessions, isEarlierCopy, sessionTable } from './describe.ts'
import { listAllSessionFiles } from './index.ts'

export const SESSIONS_USAGE = `Usage:
  ${COMMAND} sessions [<instance>] [-n <count>] [--all]

Lists sessions across your instances, newest first: short ID, instance, last
activity, name and folder. Shows 20 unless you ask for more.
Resume one from anywhere: ${COMMAND} --resume <short ID>`

const DEFAULT_COUNT = 20

export async function sessionsCommand(args: readonly string[], { shell, out }: CommandContext) {
  let count = DEFAULT_COUNT
  let instanceName: string | undefined
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string
    if (arg === '--help' || arg === '-h') {
      out(SESSIONS_USAGE)
      return
    }
    if (arg === '--all') {
      count = Number.POSITIVE_INFINITY
    } else if (arg === '-n') {
      count = Number.parseInt(args[++index] ?? '', 10)
      if (!Number.isInteger(count) || count < 1) throw new UserError('-n needs a number above 0.')
    } else if (arg.startsWith('-') || instanceName !== undefined) {
      throw new UserError(`Unknown argument: ${arg}\n\n${SESSIONS_USAGE}`)
    } else {
      instanceName = arg
    }
  }

  const config = loadConfig(mclaudeHome(shell), shell)
  const instances = instanceName ? [requireInstance(config, instanceName)] : config.instances
  const files = listAllSessionFiles(instances)
  if (files.length === 0) {
    out(instanceName ? `Instance "${instanceName}" has no sessions.` : 'No sessions found.')
    return
  }
  // The newest files are read, then ordered by what the transcripts themselves say.
  const sessionIds = new Set(files.map((file) => file.sessionId))
  const read = files.slice(0, count)
  const shown = (await describeSessions(read))
    // A conversation that went on under another ID is listed once, as it is now.
    .filter((session) => !isEarlierCopy(session, sessionIds))
    .sort((a, b) => lastActive(b) - lastActive(a))
  for (const line of sessionTable(shown, shell)) out(line)
  if (files.length > read.length) {
    out(`${files.length - read.length} older sessions are not shown. Use --all or -n <count>.`)
  }
  out('')
  out(`Resume one from anywhere: ${COMMAND} --resume <ID>`)
}

function lastActive({ file, summary }: DescribedSession): number {
  return summary?.lastActiveAt ? Date.parse(summary.lastActiveAt) : file.modified
}
