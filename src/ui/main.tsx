// The screen process. mclaude starts it as a helper, with the terminal handed
// over, and it ends before `claude` starts. It writes what the user chose to
// the file it was given. Running the screen in a process of its own means
// nothing of mclaude is still reading the keyboard when `claude` takes over.

import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { render, useApp } from 'ink'
import { type ReactNode, useEffect, useState } from 'react'
import { archiveTranscript } from '../assets/archive.ts'
import { compactRequest, compactWithClaude, saveSummary } from '../assets/compact.ts'
import { loadPins, savePins, withoutPin, withPin } from '../assets/pins.ts'
import { findAsset, parseAsset } from '../assets/resolve.ts'
import { assetId } from '../assets/types.ts'
import { UserError } from '../errors.ts'
import { suggestInstance } from '../instances/command.ts'
import {
  addInstance,
  type Config,
  changeInstance,
  loadConfig,
  removeInstance,
  requireInstance,
  saveConfig,
  setDefaultInstance,
} from '../instances/config.ts'
import { credentialInUse } from '../instances/credential.ts'
import { discoverInstances } from '../instances/discover.ts'
import { renameInstance } from '../instances/rename.ts'
import {
  childrenOf,
  describe,
  instancesOf,
  readOf,
  searchOf,
  type Viewer,
} from '../internal/browse.ts'
import { listBackgroundWith, mayStillRun } from '../launch/background.ts'
import { incognitoFolder } from '../launch/incognito.ts'
import { processIsAlive, removeStaleRuns, screenFolder } from '../launch/launches.ts'
import { claudeVersion, findClaude } from '../launch/run.ts'
import { linkedCount, linkedNote } from '../launch/staging.ts'
import { startableOf } from '../launch/start.ts'
import { VERSION } from '../names.ts'
import { absolutePath, type Env, mclaudeHome } from '../paths.ts'
import { mountWarning, protectedFolderWarning } from '../platform.ts'
import { type ChoiceQuestion, type HomeContext, readChoice, readHomeContext } from '../screen.ts'
import { describeSessions } from '../sessions/describe.ts'
import { listAllSessionFiles, type SessionFile } from '../sessions/index.ts'
import { recentSessions } from '../sessions/recent.ts'
import { ChoiceDialog } from './ChoiceDialog.tsx'
import { Window } from './components.tsx'
import { InstancesApp, type ScreenResult, type ScreenServices } from './InstancesApp.tsx'
import { type Palette, pickPalette } from './theme.ts'
import { takeWindow } from './window.ts'

const COMPACT_TIMEOUT_MS = 5 * 60 * 1000

/**
 * Ends the Ink app with the screen's answer, which `waitUntilExit` hands on.
 * The last thing drawn is nothing, so the screen leaves no trace behind, as
 * Claude Code's own dialogs do when they close.
 */
function useClosing<Result>(): [boolean, (result: Result) => void] {
  const { exit } = useApp()
  const [answer, setAnswer] = useState<{ result: Result } | null>(null)
  useEffect(() => {
    if (answer) exit(answer.result)
  }, [answer, exit])
  return [answer !== null, (result) => setAnswer({ result })]
}

function Root(props: {
  services: ScreenServices
  launchArgs: readonly string[]
  home?: HomeContext
}) {
  const [isClosing, close] = useClosing<ScreenResult>()
  if (isClosing) return null
  return (
    <InstancesApp
      services={props.services}
      launchArgs={props.launchArgs}
      {...(props.home ? { home: props.home } : {})}
      onDone={close}
    />
  )
}

function ChoiceRoot(props: { question: ChoiceQuestion; palette: Palette }) {
  const [isClosing, close] = useClosing<string>()
  if (isClosing) return null
  return (
    <Window>
      <ChoiceDialog question={props.question} palette={props.palette} onDone={close} />
    </Window>
  )
}

/** Draws a screen until the user is done with it, clears it, and returns what it answered. */
async function show(
  tree: ReactNode,
  options: {
    exitOnCtrlC?: boolean
    /** True for an answer after which Claude Code starts and takes the window itself. */
    startsClaude?: (answer: unknown) => boolean
  } = {},
): Promise<unknown> {
  // The screen has the whole window while it is up, and gives it back when it closes.
  const window = takeWindow()
  const app = render(tree, { exitOnCtrlC: options.exitOnCtrlC ?? true })
  let answer: unknown
  try {
    answer = await app.waitUntilExit()
    return answer
  } finally {
    app.unmount()
    await window.leave({ clear: options.startsClaude?.(answer) ?? false })
  }
}

/**
 * Runs one screen and writes its result, as JSON, to `resultFile`.
 * `home <context file>` is the first screen as home: `mclaude` alone.
 * `instances <launch arguments...>` is the same screen, asking which instance a typed command runs in.
 * `choice <question file>` asks one question.
 */
export async function runScreen(
  screen: string,
  resultFile: string,
  rest: readonly string[],
  shell: Env,
  cwd: string,
): Promise<number> {
  let result: unknown
  if (screen === 'choice') {
    const question = JSON.parse(readFileSync(rest[0] ?? '', 'utf8')) as ChoiceQuestion
    // Ctrl+C must not answer a question such as "discard this conversation?".
    const key = await show(<ChoiceRoot question={question} palette={pickPalette(shell)} />, {
      exitOnCtrlC: false,
    })
    result = typeof key === 'string' ? { key } : {}
  } else {
    const home = mclaudeHome(shell)
    // Not waited for: the screen opens at once, and what is left over goes meanwhile.
    const background = listBackgroundWith(shell, cwd)
    void removeStaleRuns(home, processIsAlive, (record) =>
      mayStillRun(loadConfig(home, shell), record, background),
    ).catch(() => {})
    let answer: unknown
    try {
      answer = await show(
        screen === 'home' ? (
          <Root
            services={instanceServices(shell, cwd)}
            launchArgs={[]}
            home={readHomeContext(rest[0])}
          />
        ) : (
          <Root services={instanceServices(shell, cwd)} launchArgs={rest} />
        ),
        { startsClaude: (given) => readChoice(given).kind === 'launch' },
      )
    } finally {
      // What the screen read, such as the text of a conversation, goes with it.
      rmSync(screenFolder(home, process.pid), { recursive: true, force: true })
    }
    result =
      answer && typeof answer === 'object' && 'kind' in answer
        ? (answer as ScreenResult)
        : ({ kind: 'quit' } satisfies ScreenResult)
  }
  writeFileSync(resultFile, JSON.stringify(result), { mode: 0o600 })
  return 0
}

/** The config with one instance only, when that instance is named. */
function within(config: Config, only: string | undefined): Config {
  if (only === undefined) return config
  return { ...config, instances: config.instances.filter((instance) => instance.name === only) }
}

function instanceServices(shell: Env, cwd: string): ScreenServices {
  const home = mclaudeHome(shell)
  // The session files of an instance, listed once: the screen lives for one choice.
  const sessionFiles = new Map<string, SessionFile[]>()
  // The launcher looks at every instance, and has nothing attached: it only pins.
  const viewerOf = (only?: string): Viewer => ({
    // Named, an instance is all there is to look at.
    config: within(loadConfig(home, shell), only),
    home,
    env: shell,
    instance: null,
    attached: [],
    pins: loadPins(home),
    room: join(screenFolder(home, process.pid), 'reading'),
  })
  // Helper calls run in a folder that belongs to no project.
  const neutral = () => (existsSync(home) ? home : tmpdir())
  /** Works out a new config from the one on disk, saves it and returns it. */
  const saved = (change: (config: Config) => Config): Config => {
    const config = change(loadConfig(home, shell))
    saveConfig(home, config)
    return config
  }
  return {
    env: shell,
    version: VERSION,
    palette: pickPalette(shell),
    loadConfig: () => loadConfig(home, shell),
    addInstance: (draft) => {
      const config = addInstance(loadConfig(home, shell), draft, home)
      saveConfig(home, config)
      return config
    },
    credential: async (instance) => {
      try {
        return await credentialInUse(instance, shell, findClaude(shell, cwd), neutral())
      } catch (error) {
        return { state: 'unknown', reason: (error as Error).message }
      }
    },
    claudeVersion: () => claudeVersion(shell, neutral()),
    discover: (known) => discoverInstances(shell, known),
    suggest: (typed) => suggestInstance(typed, shell, cwd),
    resolveFolder: (typed) => absolutePath(typed, shell, cwd),
    folderExists: (folder) => existsSync(folder),
    now: () => new Date(),
    // A pin whose item is gone is handed to no session, so it is not counted.
    pinned: async () => {
      const config = loadConfig(home, shell)
      return loadPins(home).filter((pin) => findAsset(config, home, pin.asset)).length
    },
    sessions: (from, count, name) => {
      let files = sessionFiles.get(name)
      if (!files) {
        files = listAllSessionFiles([requireInstance(loadConfig(home, shell), name)])
        sessionFiles.set(name, files)
      }
      return recentSessions(files, from, count, home, shell)
    },
    incognitoCredential: async (instance) => {
      try {
        return await credentialInUse(
          { ...instance, configDir: incognitoFolder(home, instance.name) },
          shell,
          findClaude(shell, cwd),
          neutral(),
        )
      } catch (error) {
        return { state: 'unknown', reason: (error as Error).message }
      }
    },
    resumable: (id) => {
      const asset = parseAsset(id, loadConfig(home, shell), home)
      if (asset.ref.kind !== 'transcript') {
        throw new UserError(`${assetId(asset.ref)} is not a conversation.`)
      }
      if (asset.archived) {
        throw new UserError(
          `${assetId(asset.ref)} is only in Metaclaude's archive now, so Claude Code cannot resume it. It can still be read and attached.`,
        )
      }
      return { instance: asset.ref.instance, sessionId: asset.ref.name }
    },
    startable: async (id) => {
      const config = loadConfig(home, shell)
      const asset = parseAsset(id, config, home)
      // What the conversation said about itself is remembered, so a long one is read once.
      const [described] = await describeSessions(
        [
          {
            instance: asset.ref.instance,
            sessionId: asset.ref.name,
            project: '',
            path: asset.path,
            modified: asset.modified,
            size: asset.size,
          },
        ],
        home,
      )
      const said = {
        ...(described?.summary?.label ? { label: described.summary.label } : {}),
        ...(described?.summary?.cwd ? { ran: described.summary.cwd } : {}),
      }
      const isThere = (folder: string) => existsSync(folder) && statSync(folder).isDirectory()
      return startableOf(config, asset, said, isThere, cwd)
    },
    browser: {
      tree: async () => {
        const viewer = viewerOf()
        const pinned = viewer.pins.flatMap((pin) => {
          const found = findAsset(viewer.config, home, pin.asset)
          return found ? [found] : []
        })
        return { instances: instancesOf(viewer), pinned: await describe(viewer, pinned) }
      },
      children: (request) => childrenOf(viewerOf(), request),
      read: (id, from, find) => readOf(viewerOf(), id, from, find),
      search: (query, part, name) =>
        searchOf(
          viewerOf(name),
          query,
          part === 'quick' ? ['memory', 'skill', 'summary'] : ['transcript'],
          part === 'quick' ? 3000 : 7000,
        ),
      act: async (action, id, useFor) => {
        const config = loadConfig(home, shell)
        const asset = parseAsset(id, config, home)
        const name = assetId(asset.ref)
        switch (action) {
          case 'pin': {
            savePins(home, withPin(loadPins(home), asset.ref, useFor, new Date()))
            const also = linkedNote(linkedCount(config, asset))
            return also
              ? `Pinned ${also}: ${name}. Every session gets them from now on.`
              : `Pinned ${name}. Every session gets it from now on.`
          }
          case 'unpin':
            savePins(home, withoutPin(loadPins(home), asset.ref))
            return `Unpinned ${name}.`
          case 'archive':
            archiveTranscript(home, asset)
            return `Archived ${name}. The copy is in Metaclaude's own folder.`
          case 'compact': {
            const instance = requireInstance(config, asset.ref.instance)
            const text = await compactWithClaude(
              await compactRequest(asset),
              instance,
              shell,
              findClaude(shell, cwd),
              COMPACT_TIMEOUT_MS,
            )
            saveSummary(home, asset, text, new Date())
            return `Saved a summary of ${name}. It is under Summaries of "${asset.ref.instance}".`
          }
          default:
            return 'That cannot be done from here.'
        }
      },
    },
    renameInstance: (from, to) =>
      saved((config) => renameInstance(config, home, from, to, processIsAlive)),
    setDefaultInstance: (name) => saved((config) => setDefaultInstance(config, name)),
    setDefaultFlags: (name, flags) =>
      saved((config) => changeInstance(config, name, { defaultFlags: flags }, home)),
    removeInstance: (name) => saved((config) => removeInstance(config, name)),
    setSharing: (isolated) => {
      let config = loadConfig(home, shell)
      for (const instance of config.instances) {
        const wanted = isolated.has(instance.name)
        if ((instance.isolated ?? false) !== wanted) {
          config = changeInstance(config, instance.name, { isolated: wanted }, home)
        }
      }
      saveConfig(home, config)
      return config
    },
    warnings: (instance) => {
      const warning = protectedFolderWarning(instance.configDir, shell)
      return warning ? [warning] : []
    },
    notice: mountWarning(home),
  }
}
