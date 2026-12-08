// `mclaude uninstall`: takes Metaclaude off the machine. It removes
// Metaclaude's own folder and the data folder Claude Code kept for the plugin
// in each instance, and it does not touch an instance's login, settings or
// conversations.
//
// Metaclaude wrote nothing into an instance. Claude Code itself leaves two
// small traces of the session plugin there. One is a data folder, which is
// removed here. The other is a note in the instance's `.claude.json` that the
// plugin was used. That note stays: Metaclaude does not edit an instance's
// state file.

import { existsSync, readdirSync, rmdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ATTACH_COMMAND } from './claude.ts'
import { UserError } from './errors.ts'
import type { CommandContext } from './instances/command.ts'
import { type Instance, loadConfig } from './instances/config.ts'
import { backgroundOf, listBackgroundWith } from './launch/background.ts'
import { cleanEnvironment } from './launch/env.ts'
import { leftLaunches, liveLaunches, processIsAlive } from './launch/launches.ts'
import { captureClaude, findClaude } from './launch/run.ts'
import { COMMAND, HOME_VARIABLE, PRODUCT } from './names.ts'
import {
  type Env,
  folderKey,
  isInside,
  mclaudeHome,
  plainCommand,
  tildePath,
  userHome,
} from './paths.ts'
import { PLUGIN_DATA_FOLDER } from './plugin/unpack.ts'
import { askChoice } from './screen.ts'
import { selfCommand } from './self.ts'

export const UNINSTALL_USAGE = `Usage:
  ${COMMAND} uninstall [--yes] [--delete-archive]

Removes ${PRODUCT}'s own folder, the data folder Claude Code kept for its
plugin in each instance, and this program. The logins, settings and
conversations of your instances are not touched. One trace stays: the note in
each instance's .claude.json that the plugin was used, because ${PRODUCT}
does not edit that file.

  --yes              Do not ask. Archived conversations are kept unless
                     --delete-archive is given too
  --delete-archive   Also delete the conversations you archived`

const LOGOUT_TIMEOUT_MS = 30_000

export async function uninstallCommand(
  args: readonly string[],
  context: CommandContext,
  interactive: boolean,
): Promise<number> {
  const { shell, cwd, out } = context
  if (args.includes('--help') || args.includes('-h')) {
    out(UNINSTALL_USAGE)
    return 0
  }
  const unknown = args.find((arg) => arg !== '--yes' && arg !== '--delete-archive')
  if (unknown) throw new UserError(`Unknown argument: ${unknown}\n\n${UNINSTALL_USAGE}`)
  const yes = args.includes('--yes')
  let deleteArchive = args.includes('--delete-archive')

  const home = mclaudeHome(shell)
  const config = existsSync(home) ? loadConfig(home, shell) : { instances: [] as Instance[] }
  refuseUnlessOwnFolder(home, shell, config.instances)
  const live = liveLaunches(home, processIsAlive)
  if (live.length > 0) {
    throw new UserError(
      `${live.length} session${live.length === 1 ? ' is' : 's are'} still running through ${PRODUCT}. End ${live.length === 1 ? 'it' : 'them'} first: removing ${PRODUCT} under a running session would break it.`,
    )
  }
  // A session that was sent to the background has no launcher any more, and
  // still reads what its launch staged. Claude Code says whether it is there.
  const list = listBackgroundWith(shell, cwd)
  const running: string[] = []
  for (const record of leftLaunches(home, processIsAlive)) {
    const sessions = await backgroundOf(loadConfig(home, shell), record, list)
    const ids = sessions === 'unknown' ? record.jobs : sessions.map((session) => session.id)
    for (const id of ids) running.push(`  ${COMMAND} ${record.instance} rm ${id}`)
  }
  if (running.length > 0) {
    const one = running.length === 1
    // `claude rm` stops a session and takes it off Claude Code's list (observed on
    // v2.1.337). The conversation stays, and `--resume` still finds it.
    throw new UserError(
      `${one ? 'A session' : `${running.length} sessions`} that ${PRODUCT} started may still run in the background. Removing ${PRODUCT} under ${one ? 'it' : 'them'} would break ${one ? 'it' : 'them'}. End ${one ? 'it' : 'each'} first. This stops ${one ? 'it' : 'one'} and keeps its conversation:\n${running.join('\n')}\nTo look at ${one ? 'it' : 'one'} before that, use "${ATTACH_COMMAND}" in place of "rm".`,
    )
  }
  const archive = join(home, 'archive')
  const archived = countFiles(archive, '.jsonl')

  if (!yes) {
    if (!interactive) {
      throw new UserError(`Run it at a terminal, or say so with: ${COMMAND} uninstall --yes`)
    }
    const answer = await askChoice(
      {
        title: `Uninstall ${PRODUCT}?`,
        subtitle: [
          `This removes ${tildePath(home, shell)}, the plugin's data folder in each instance, and this program.`,
          'The logins, settings and conversations of your instances are not touched.',
        ],
        options: [
          { key: 'no', label: 'No, keep it' },
          { key: 'yes', label: 'Yes, uninstall' },
        ],
      },
      shell,
      cwd,
    )
    if (answer !== 'yes') {
      out('Nothing was removed.')
      return 0
    }
    if (archived > 0 && !deleteArchive) {
      const keep = await askChoice(
        {
          title: `You archived ${archived} conversation${archived === 1 ? '' : 's'}`,
          subtitle: [
            'They exist nowhere else once Claude Code has cleaned up the originals.',
            `Kept, they stay in ${tildePath(archive, shell)}.`,
          ],
          options: [
            { key: 'keep', label: 'Keep them' },
            { key: 'delete', label: 'Delete them too' },
          ],
        },
        shell,
        cwd,
      )
      deleteArchive = keep === 'delete'
    }
  }

  // An incognito folder has a login of its own. Log out, so no stored login is left behind.
  const incognito = join(home, 'incognito')
  for (const name of listing(incognito)) {
    const folder = join(incognito, name)
    const owner = config.instances.find((instance) => instance.name === name)
    try {
      const claude = findClaude(shell, cwd)
      const env = cleanEnvironment(shell, {
        name,
        configDir: folder,
        env: owner?.env ?? {},
        passEnv: [],
        defaultFlags: [],
      }).env
      const result = await captureClaude(
        { claude, args: ['auth', 'logout'], env, cwd: home },
        LOGOUT_TIMEOUT_MS,
      )
      if (result.code !== 0 || result.timedOut) throw new Error('logout failed')
      out(`Logged out of the incognito folder of "${name}".`)
    } catch {
      out(
        `Could not log out of the incognito folder of "${name}". The folder is removed all the same. On a Mac, look in Keychain Access for a "Claude Code" entry that names ${tildePath(folder, shell)} and delete it.`,
      )
    }
  }

  for (const instance of config.instances) {
    const data = join(instance.configDir, 'plugins', 'data', PLUGIN_DATA_FOLDER)
    if (existsSync(data)) {
      rmSync(data, { recursive: true, force: true })
      out(`Removed the plugin's data folder from "${instance.name}".`)
    }
  }

  // Only what mclaude put there is removed, name by name. The folder itself goes when that leaves it empty.
  for (const name of OWN_ENTRIES) {
    if (name === 'archive' && !deleteArchive && archived > 0) continue
    rmSync(join(home, name), { recursive: true, force: true })
  }
  try {
    rmdirSync(home)
    out(`Removed ${tildePath(home, shell)}.`)
  } catch {
    const left = listing(home)
    out(
      left.length === 1 && left[0] === 'archive'
        ? `Removed ${tildePath(home, shell)}, except the ${archived} archived conversation${archived === 1 ? '' : 's'} in ${tildePath(archive, shell)}.`
        : `Removed ${PRODUCT}'s files from ${tildePath(home, shell)}. The folder stays, because it holds other things: ${left.join(', ')}.`,
    )
  }

  const program = selfCommand()
  if (program.length === 1) {
    try {
      rmSync(program[0] as string)
      out(`Removed ${tildePath(program[0] as string, shell)}.`)
    } catch (error) {
      out(`Could not remove ${program[0]}: ${(error as Error).message}. Delete it by hand.`)
    }
  }

  if (config.instances.length > 0) {
    out('')
    // The user may have installed the plugin in an instance. That is theirs to remove.
    out(
      `If you installed the plugin in an instance, remove it there with: /plugin uninstall mclaude@metaclaude`,
    )
    out(`Your instances start without ${PRODUCT} like this:`)
    for (const instance of config.instances) {
      out(`  ${plainCommand(instance.configDir, shell)}`)
    }
  }
  return 0
}

/** Everything mclaude keeps in its own folder. Uninstall removes these and nothing else. */
const OWN_ENTRIES = [
  'config.json',
  'pins.json',
  'launches',
  'sessions',
  'run',
  'bin',
  'plugin',
  'incognito',
  'summaries',
  'cache',
  'archive',
]

/**
 * Stops an uninstall whose folder is not plainly mclaude's own. `MCLAUDE_HOME`
 * can be set to anything, and it is easy to confuse with `CLAUDE_CONFIG_DIR`.
 */
function refuseUnlessOwnFolder(home: string, shell: Env, instances: readonly Instance[]): void {
  const key = folderKey(home)
  const refuse = (why: string) => {
    throw new UserError(
      `${home} ${why}, so nothing was removed. Check ${HOME_VARIABLE}: it should name ${PRODUCT}'s own folder.`,
    )
  }
  if (key === folderKey(userHome(shell)) || key === '/') refuse('is your home folder')
  for (const instance of instances) {
    const other = folderKey(instance.configDir)
    if (isInside(other, key) || isInside(key, other)) {
      refuse(`holds, or is inside, the folder of instance "${instance.name}"`)
    }
  }
  if (existsSync(home) && !existsSync(join(home, 'config.json'))) {
    refuse(`has no config.json and does not look like ${PRODUCT}'s folder`)
  }
}

function listing(folder: string): string[] {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}

function countFiles(folder: string, suffix: string): number {
  let count = 0
  for (const name of listing(folder)) {
    const path = join(folder, name)
    try {
      if (statSync(path).isDirectory()) count += countFiles(path, suffix)
      else if (name.endsWith(suffix)) count++
    } catch {
      // Gone in the meantime.
    }
  }
  return count
}
