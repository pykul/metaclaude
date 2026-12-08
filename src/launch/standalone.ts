// A session that Metaclaude did not start.
//
// Metaclaude's plugin can be installed in an instance, from the marketplace
// in this repository. Plain `claude` there then loads the plugin,
// with no launcher in front of it: no `MCLAUDE_LAUNCH`, no clean environment,
// no flags. The plugin's hooks and its mod still reach this program, and what
// they need is worked out here from the two things they know: the session's
// ID, and the config folder Claude Code runs in.
//
// Such a session has the library of its own instance, and nothing of another:
// a plugin that was installed into one account's folder does not reach into
// the others. What needs something in front of `claude` is not there: other
// accounts, the clean environment, incognito, the first screen.
//
// When the launcher starts a session in an instance that also has the plugin
// installed, the launcher's copy takes the installed one's place (documented:
// a `--plugin-dir` plugin "replaces a same-named installed marketplace
// plugin"), and the session is the launcher's, as ever.
// https://code.claude.com/docs/en/plugins/loading.md

import { JOB_DIR_VARIABLE } from '../claude.ts'
import {
  addInstance,
  type Config,
  findInstance,
  type Instance,
  loadConfig,
  saveConfig,
} from '../instances/config.ts'
import { nameFromFolder } from '../instances/discover.ts'
import { CONFIG_DIR_VARIABLE } from '../names.ts'
import { absolutePath, defaultConfigDir, type Env, folderKey, mclaudeHome } from '../paths.ts'
import { LAUNCH_VARIABLE } from '../self.ts'
import {
  type LaunchRecord,
  launchOfSession,
  loadLaunch,
  recordSession,
  saveLaunch,
  standaloneLaunchId,
} from './launches.ts'

/** True when the launcher did not start the session this program was called from. */
export function isStandalone(shell: Env): boolean {
  return !shell[LAUNCH_VARIABLE]
}

/** The config folder a session runs in: the one Claude Code was pointed at, or its default. */
export function sessionFolder(shell: Env): string {
  const named = shell[CONFIG_DIR_VARIABLE]
  return named ? absolutePath(named, shell) : defaultConfigDir(shell)
}

/**
 * The instance that a config folder is. A folder Metaclaude does not know yet
 * becomes an instance here, under a name made from the folder's, as the first
 * screen would have added it. With `remember` off nothing is written.
 */
export function instanceOfFolder(
  home: string,
  shell: Env,
  remember: boolean,
): { config: Config; instance: Instance } | undefined {
  const config = loadConfig(home, shell)
  const folder = sessionFolder(shell)
  const known = config.instances.find(
    (instance) => folderKey(instance.configDir) === folderKey(folder),
  )
  if (known) return { config, instance: known }
  const base = nameFromFolder(folder) || 'claude'
  for (let attempt = 1; attempt <= 20; attempt++) {
    const name = attempt === 1 ? base : `${base}-${attempt}`
    try {
      const added = addInstance(
        config,
        { name, configDir: folder, env: {}, passEnv: [], defaultFlags: [] },
        home,
      )
      if (remember) saveConfig(home, added)
      const instance = findInstance(added, name)
      return instance ? { config: added, instance } : undefined
    } catch {
      // The name is taken, or is a word of the command line. The next one is tried.
    }
  }
  return undefined
}

/** Programs that only pass a command on. The session is the first process above them. */
const SHELLS = new Set(['sh', 'dash', 'bash', 'zsh', 'ash', 'ksh', 'fish', 'env'])

/**
 * The process of the session that this program was called from: the nearest
 * one above it that is not a shell. A hook is run through a shell, and the mod
 * runs this program directly. 0 when it cannot be told. It stands where a
 * launcher's process stands in a launch, so that a later sweep can see that
 * the session is still there without asking anyone.
 */
export function sessionProcess(): number {
  let pid = process.ppid
  for (let step = 0; step < 6 && pid > 1; step++) {
    let line: string
    try {
      line = Bun.spawnSync(['ps', '-o', 'ppid=', '-o', 'comm=', '-p', String(pid)])
        .stdout.toString()
        .trim()
    } catch {
      return 0
    }
    const match = /^(\d+)\s+(.+)$/.exec(line)
    if (!match) return 0
    const name = (match[2] as string).split('/').pop()?.replace(/^-/, '') ?? ''
    if (!SHELLS.has(name)) return pid
    pid = Number(match[1])
  }
  return 0
}

export interface Standalone {
  home: string
  config: Config
  instance: Instance
  record: LaunchRecord
}

/**
 * The launch of a session that has no launcher: found, or made for it.
 *
 * Its ID comes from the session's ID, so everything that starts with the
 * session names the same launch. A session that is resumed finds what it had
 * attached. One that is new starts with the pins, and so does one after
 * `/clear`, which is a new session to Claude Code.
 *
 * @param write false for a caller that must write nothing, such as a hook
 *   that runs beside the one that stages. It then gets the launch as it is,
 *   or as it is about to be.
 */
export function standaloneLaunch(
  shell: Env,
  sessionId: string,
  cwd: string,
  write: boolean,
): Standalone | undefined {
  if (!sessionId || !isStandalone(shell)) return undefined
  const home = mclaudeHome(shell)
  const found = instanceOfFolder(home, shell, write)
  if (!found) return undefined
  const { config, instance } = found
  const id = standaloneLaunchId(sessionId)
  const existing = loadLaunch(home, id)
  // What the session had attached when the launcher last ran it comes along.
  const earlier = existing ? undefined : launchOfSession(home, sessionId)
  const record: LaunchRecord = existing ?? {
    id,
    instance: instance.name,
    incognito: false,
    // With `write` off this record is not kept, so the process is not looked for.
    pid: write && !existing ? sessionProcess() : 0,
    createdAt: new Date().toISOString(),
    attached: earlier?.attached ?? [],
    sessions: [],
    jobs: [],
    cwd,
    standalone: true,
  }
  if (record.instance !== instance.name) return undefined
  if (write) {
    if (!existing) saveLaunch(home, record)
    const jobFolder = shell[JOB_DIR_VARIABLE]
    recordSession(home, id, sessionId, jobFolder ? (jobFolder.split('/').pop() ?? '') : '')
    return { home, config, instance, record: loadLaunch(home, id) ?? record }
  }
  return { home, config, instance, record }
}
