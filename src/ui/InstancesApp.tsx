// The screens `mclaude` opens when no instance is named: the first screen of
// `Home.tsx`, and from it the browser, adding an instance by name or folder,
// finding the Claude Code folders already on the machine, and choosing who
// shares. With no instances yet, it opens on that search.

import { Box, Text, useWindowSize } from 'ink'
import { useEffect, useMemo, useState } from 'react'
import { UserError } from '../errors.ts'
import type { Config, Instance, InstanceDraft } from '../instances/config.ts'
import type { Credential } from '../instances/credential.ts'
import type { Candidate } from '../instances/discover.ts'
import type { IncognitoKind } from '../launch/args.ts'
import type { Startable } from '../launch/start.ts'
import { PRODUCT } from '../names.ts'
import { type Env, tildePath } from '../paths.ts'
import type { HomeContext } from '../screen.ts'
import type { RecentPage } from '../sessions/recent.ts'
import { printable } from '../table.ts'
import { type BrowserServices, BrowserView } from './BrowserView.tsx'
import { Dialog, type Row, Rows, TextField, useRowFocus, Window } from './components.tsx'
import { BANNER_LINES, Banner, Home } from './Home.tsx'
import { IncognitoView } from './IncognitoView.tsx'
import { InstanceView } from './InstanceView.tsx'
import { ManageView } from './ManageView.tsx'
import { ResumeView } from './ResumeView.tsx'
import { SharingView } from './SharingView.tsx'
import { StartView } from './StartView.tsx'
import type { Palette } from './theme.ts'

/** What the screen needs from the rest of mclaude. Tests pass their own. */
export interface ScreenServices {
  env: Env
  version: string
  palette: Palette
  loadConfig: () => Config
  /** Checks, saves and returns the new config. Throws a `UserError` when the draft is refused. */
  addInstance: (draft: InstanceDraft) => Config
  credential: (instance: Instance) => Promise<Credential>
  claudeVersion: () => Promise<string | null>
  discover: (known: readonly Instance[]) => Candidate[]
  /** Turns what was typed into a name and a folder, as `mclaude instances add` does. */
  suggest: (typed: string) => { name: string; folder: string }
  /** The full path of a folder as typed. */
  resolveFolder: (typed: string) => string
  /** The library: what the instances hold, and what can be done with it. */
  browser: BrowserServices
  /** How many items are pinned for every session. */
  pinned: () => Promise<number>
  /** The next sessions of an instance to go back to, newest first, from its `from`-th session file on. */
  sessions: (from: number, count: number, instance: string) => Promise<RecentPage>
  /** The login of the instance's separate incognito folder, which is not the instance's own. */
  incognitoCredential: (instance: Instance) => Promise<Credential>
  /** The session behind a conversation in the browser. Throws a `UserError` when it cannot be resumed. */
  resumable: (asset: string) => { instance: string; sessionId: string }
  /**
   * What a new session with a conversation attached needs to know: where it
   * can start, and in which folder. Rejects with a `UserError` for something
   * that cannot be attached.
   */
  startable: (asset: string) => Promise<Startable>
  now: () => Date
  /** Each of these saves the change and returns the new config, or throws a `UserError`. */
  renameInstance: (from: string, to: string) => Config
  setDefaultInstance: (name: string) => Config
  setDefaultFlags: (name: string, flags: string[]) => Config
  /** Forgets the instance. Its folder is not touched. */
  removeInstance: (name: string) => Config
  /** Saves which instances share nothing, and returns the new config. */
  setSharing: (isolated: ReadonlySet<string>) => Config
  /** Warnings about an instance's folder, such as a place macOS protects. */
  warnings: (instance: Instance) => string[]
  /** A notice for the top of the screen, such as a folder on a Windows drive. */
  notice: string | null
  folderExists: (folder: string) => boolean
}

export type ScreenResult =
  | {
      kind: 'launch'
      instance: string
      resume?: string
      incognito?: IncognitoKind
      /** A conversation to attach to the new session, exactly as `--attach` reads it. */
      attach?: string
      /** The folder to start in, when it is not the one `mclaude` was typed in. */
      folder?: string
    }
  | { kind: 'quit' }

type View =
  | { name: 'list'; focus?: string; note?: string }
  | { name: 'instance'; instance: string; note?: string }
  | { name: 'discover' }
  | { name: 'add' }
  // `start` names a conversation while the dialog for a new session with it attached is in front.
  | { name: 'assets'; pinning?: boolean; start?: string }
  | { name: 'sharing' }
  | { name: 'resume'; instance: string; start?: string }
  | { name: 'incognito'; instance: string }
  | { name: 'manage'; instance: string }

export function InstancesApp(props: {
  services: ScreenServices
  /** The arguments a launch will pass on, shown so the user knows what Enter starts. */
  launchArgs: readonly string[]
  /** Set when the screen is home: sessions are resumed and come back here. */
  home?: HomeContext
  /** Called once, when the user starts an instance or leaves. */
  onDone: (result: ScreenResult) => void
}) {
  const { services } = props
  const [config, setConfig] = useState(() => services.loadConfig())
  const [view, setView] = useState<View>(() =>
    config.instances.length === 0 ? { name: 'discover' } : { name: 'list' },
  )
  const [claude, setClaude] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    services.claudeVersion().then((version) => {
      if (live) setClaude(version)
    })
    return () => {
      live = false
    }
  }, [services])

  const done = props.onDone
  const back = () =>
    config.instances.length === 0 ? done({ kind: 'quit' }) : setView({ name: 'list' })
  // The instance a view is about. A view whose instance is gone falls back to the first screen.
  const chosen =
    'instance' in view
      ? (config.instances.find((instance) => instance.name === view.instance) ?? null)
      : null
  const needsInstance =
    view.name === 'instance' ||
    view.name === 'resume' ||
    view.name === 'incognito' ||
    view.name === 'manage'
  // The first screen draws the mark itself, as large as its own height allows.
  // A long list gets the room: the mark is one line over it in a short window.
  const short = useWindowSize().rows < 34
  const compact = (view.name === 'resume' || view.name === 'incognito') && short

  // The dialog that asks where to start a new session with a conversation attached.
  const starting = (asset: string, onBack: () => void) => (
    <StartView
      palette={services.palette}
      env={services.env}
      asset={asset}
      startable={services.startable}
      onStart={(instance, conversation) =>
        done({
          kind: 'launch',
          instance,
          attach: conversation.attach,
          ...(conversation.folder ? { folder: conversation.folder } : {}),
        })
      }
      onBack={onBack}
    />
  )

  return (
    <Window>
      {(view.name === 'assets' && view.start === undefined) ||
      view.name === 'list' ||
      (needsInstance && !chosen) ? null : (
        <Banner
          palette={services.palette}
          version={services.version}
          claude={claude}
          compact={compact}
        />
      )}
      {view.name === 'assets' ? (
        // The library stays as it is behind the dialog, and is there again after Esc.
        <>
          <BrowserView
            services={services.browser}
            onBack={() => setView({ name: 'list' })}
            paused={view.start !== undefined}
            {...(view.pinning ? { pinning: true } : {})}
            {...(props.home
              ? {
                  onResume: (asset: string) => {
                    const target = services.resumable(asset)
                    done({ kind: 'launch', instance: target.instance, resume: target.sessionId })
                  },
                  onStart: (asset: string) => setView({ ...view, start: asset }),
                }
              : {})}
          />
          {view.start !== undefined
            ? starting(view.start, () =>
                setView({ name: 'assets', ...(view.pinning ? { pinning: true } : {}) }),
              )
            : null}
        </>
      ) : view.name === 'sharing' ? (
        <SharingView
          palette={services.palette}
          env={services.env}
          config={config}
          onSave={(isolated) => {
            setConfig(services.setSharing(isolated))
            setView({ name: 'list' })
          }}
          onBack={() => setView({ name: 'list' })}
        />
      ) : view.name === 'discover' ? (
        <Discover
          services={services}
          config={config}
          onAdded={(next, focus) => {
            const first = config.instances.length === 0
            setConfig(next)
            // Setup asks once which instances share, when there is more than one.
            if (first && next.instances.length > 1) setView({ name: 'sharing' })
            else setView(focus ? { name: 'list', focus } : { name: 'list' })
          }}
          onReload={() => setConfig(services.loadConfig())}
          onAddByHand={() => setView({ name: 'add' })}
          onBack={back}
        />
      ) : view.name === 'add' ? (
        <AddInstance
          services={services}
          first={config.instances.length === 0}
          onAdded={(next, name) => {
            setConfig(next)
            setView({ name: 'list', focus: name })
          }}
          onBack={back}
        />
      ) : view.name === 'list' || !chosen ? (
        <Home
          services={services}
          config={config}
          claude={claude}
          focusName={view.name === 'list' ? view.focus : undefined}
          launchArgs={props.launchArgs}
          {...(props.home ? { home: props.home } : {})}
          {...(view.name === 'list' && view.note ? { note: view.note } : {})}
          onChoose={(instance) =>
            // At home an instance opens. For a command that was typed, it is where the command runs.
            props.home
              ? setView({ name: 'instance', instance: instance.name })
              : done({ kind: 'launch', instance: instance.name })
          }
          onAdd={() => setView({ name: 'add' })}
          onDiscover={() => setView({ name: 'discover' })}
          onLibrary={() => setView({ name: 'assets' })}
          onPin={() => setView({ name: 'assets', pinning: true })}
          onSharing={() => setView({ name: 'sharing' })}
          onQuit={() => done({ kind: 'quit' })}
        />
      ) : view.name === 'instance' ? (
        <InstanceView
          key={`${chosen.name} ${view.note ?? ''}`}
          services={services}
          config={config}
          instance={chosen}
          {...(view.note ? { note: view.note } : {})}
          onNew={() => done({ kind: 'launch', instance: chosen.name })}
          onResume={() => setView({ name: 'resume', instance: chosen.name })}
          onIncognito={() => setView({ name: 'incognito', instance: chosen.name })}
          onManage={() => setView({ name: 'manage', instance: chosen.name })}
          onBack={() => setView({ name: 'list', focus: chosen.name })}
        />
      ) : view.name === 'resume' ? (
        <>
          <ResumeView
            services={services}
            instance={chosen.name}
            linesAbove={compact ? 1 : BANNER_LINES}
            paused={view.start !== undefined}
            onResume={(sessionId) =>
              done({ kind: 'launch', instance: chosen.name, resume: sessionId })
            }
            onStart={(asset) => setView({ ...view, start: asset })}
            onBack={() => setView({ name: 'instance', instance: chosen.name })}
          />
          {view.start !== undefined
            ? starting(view.start, () => setView({ name: 'resume', instance: chosen.name }))
            : null}
        </>
      ) : view.name === 'incognito' ? (
        <IncognitoView
          services={services}
          instance={chosen}
          onStart={(kind) => done({ kind: 'launch', instance: chosen.name, incognito: kind })}
          onBack={() => setView({ name: 'instance', instance: chosen.name })}
        />
      ) : (
        <ManageView
          services={services}
          config={config}
          instance={chosen}
          onChanged={setConfig}
          onRenamed={(next, name, said) => {
            setConfig(next)
            setView({ name: 'instance', instance: name, note: said })
          }}
          onRemoved={(next, said) => {
            setConfig(next)
            // With the last instance gone, the screen is back where a first run starts.
            setView(
              next.instances.length === 0 ? { name: 'discover' } : { name: 'list', note: said },
            )
          }}
          onBack={() => setView({ name: 'instance', instance: chosen.name })}
        />
      )}
    </Window>
  )
}

function Discover(props: {
  services: ScreenServices
  config: Config
  onAdded: (config: Config, focus?: string) => void
  /** Called when some instances were added and one was refused. */
  onReload: () => void
  onAddByHand: () => void
  onBack: () => void
}) {
  const { services, config } = props
  const first = config.instances.length === 0
  const candidates = useMemo(() => services.discover(config.instances), [services, config])
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(() => new Set())
  // Everything found is selected unless the user took it out. This holds when the list is read again.
  const checked = new Set(
    candidates.map((candidate) => candidate.name).filter((name) => !unchecked.has(name)),
  )
  const [problem, setProblem] = useState<string | null>(null)
  const folderWidth = Math.max(
    0,
    ...candidates.map((candidate) => tildePath(candidate.configDir, services.env).length),
  )

  const rows: Row[] = [
    ...candidates.map((candidate) => {
      const parts = [
        tildePath(candidate.configDir, services.env).padEnd(folderWidth),
        candidate.source,
      ]
      const variables = Object.entries(candidate.env).map(([name, value]) => `${name}=${value}`)
      if (variables.length > 0) parts.push(variables.join(' '))
      if (candidate.defaultFlags.length > 0) parts.push(candidate.defaultFlags.join(' '))
      const row: Row = {
        key: candidate.name,
        label: candidate.name,
        description: printable(`${parts[0]}  ${parts.slice(1).join(' · ')}`),
        checked: checked.has(candidate.name),
      }
      if (candidate.inlineSecrets.length > 0) {
        row.warning = `Its shell line holds ${candidate.inlineSecrets.join(', ')}. ${PRODUCT} never copies a credential: export it in your shell, and this instance takes it from there.`
      }
      return row
    }),
    { key: '+add', label: 'Add one by name or folder…' },
  ]

  const addChecked = () => {
    const chosen = candidates.filter((candidate) => checked.has(candidate.name))
    if (chosen.length === 0) {
      setProblem('Nothing is selected. Press Space on a row to select it.')
      return
    }
    let next = config
    try {
      for (const candidate of chosen) {
        next = services.addInstance({
          name: candidate.name,
          configDir: candidate.configDir,
          env: candidate.env,
          passEnv: candidate.passEnv,
          defaultFlags: candidate.defaultFlags,
        })
      }
    } catch (error) {
      setProblem(error instanceof UserError ? error.message : String(error))
      // The ones before the failure are saved. Show the list as it is now.
      props.onReload()
      return
    }
    props.onAdded(next, chosen[0]?.name)
  }

  const [focus] = useRowFocus({
    count: rows.length,
    active: true,
    onCancel: props.onBack,
    onToggle: (index) => {
      const candidate = candidates[index]
      if (!candidate) return
      const next = new Set(unchecked)
      if (!next.delete(candidate.name)) next.add(candidate.name)
      setUnchecked(next)
      setProblem(null)
    },
    onChoose: (index) => (candidates[index] ? addChecked() : props.onAddByHand()),
  })

  const count = candidates.filter((candidate) => checked.has(candidate.name)).length
  const found =
    candidates.length === 0
      ? 'No Claude Code folders were found that are not instances already.'
      : `Found ${candidates.length} Claude Code folder${candidates.length === 1 ? '' : 's'}. Select the ones to add. Nothing in them is changed.`
  return (
    <Dialog
      palette={services.palette}
      title={first ? `Welcome to ${PRODUCT}` : 'Find instances'}
      subtitle={
        first ? ['An instance is a Claude Code config folder with its own login.', found] : found
      }
      hints={
        candidates.length === 0
          ? [
              ['Enter', 'to add one by hand'],
              ['Esc', first ? 'to quit' : 'to go back'],
            ]
          : [
              ['↑/↓', 'to navigate'],
              ['Space', 'to select'],
              ['Enter', `to add ${count}`],
              ['Esc', first ? 'to quit' : 'to go back'],
            ]
      }
    >
      <Rows palette={services.palette} rows={rows} focus={focus} />
      {problem ? <Text color={services.palette.error}>{`  ${printable(problem)}`}</Text> : null}
      {first ? (
        <Box marginTop={1}>
          <Text color={services.palette.dim} wrap="wrap">
            Sessions started from the VS Code extension or the desktop app do not go through{' '}
            {PRODUCT}. They run as plain Claude Code.
          </Text>
        </Box>
      ) : null}
    </Dialog>
  )
}

function AddInstance(props: {
  services: ScreenServices
  first: boolean
  onAdded: (config: Config, name: string) => void
  onBack: () => void
}) {
  const { services } = props
  const [typed, setTyped] = useState('')
  // What was typed first decides what is asked second: a name asks for the folder, a folder for the name.
  const [draft, setDraft] = useState<{
    name: string
    folder: string
    ask: 'folder' | 'name'
  } | null>(null)
  const [second, setSecond] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const isFolder = (text: string) =>
    text.includes('/') || text.startsWith('~') || text.startsWith('.')

  if (draft === null) {
    const preview = typed.trim() ? services.suggest(typed.trim()) : null
    const there = preview ? services.folderExists(preview.folder) : false
    return (
      <Dialog
        palette={services.palette}
        title="New instance"
        subtitle={[
          'Type a name to create an instance with its own login, memory and history.',
          'Or type the folder of a Claude Code you already use, to add it as it is.',
        ]}
        hints={[
          ['Enter', 'to continue'],
          ['Esc', props.first ? 'to quit' : 'to go back'],
        ]}
      >
        <TextField
          key="first"
          palette={services.palette}
          label="Name or folder"
          value={typed}
          onChange={(value) => {
            setTyped(value)
            setProblem(null)
          }}
          onCancel={props.onBack}
          onSubmit={(value) => {
            if (!value.trim())
              return setProblem('Type a name, such as work, or a folder, such as ~/.claude')
            const next = services.suggest(value.trim())
            const ask = isFolder(value.trim()) ? 'name' : 'folder'
            setDraft({ ...next, ask })
            setSecond(ask === 'name' ? next.name : tildePath(next.folder, services.env))
          }}
          {...(problem ? { error: problem } : {})}
          {...(preview
            ? {
                note: there
                  ? `The existing folder ${tildePath(preview.folder, services.env)}, as instance "${preview.name}"`
                  : `A new instance "${preview.name}", in the new folder ${tildePath(preview.folder, services.env)}`,
              }
            : {})}
        />
      </Dialog>
    )
  }

  const folder =
    draft.ask === 'folder' && second.trim() ? services.resolveFolder(second.trim()) : draft.folder
  const name = draft.ask === 'name' ? second.trim() : draft.name
  const exists = services.folderExists(folder)
  const about = exists
    ? 'An existing folder. It stays where it is, and nothing in it is changed.'
    : 'A new folder. Claude Code creates it and asks you to sign in on the first launch.'
  return (
    <Dialog
      palette={services.palette}
      title={draft.ask === 'name' ? 'Name the instance' : `New instance "${draft.name}"`}
      subtitle={
        draft.ask === 'name'
          ? `What ${tildePath(draft.folder, services.env)} is called in Metaclaude. You start it with: mclaude <name>. Change it, or press Enter to keep it.`
          : 'Its Claude Code config folder. Change it, or press Enter to keep it.'
      }
      hints={[
        ['Enter', 'to add'],
        ['Esc', 'to go back'],
      ]}
    >
      <TextField
        key="second"
        palette={services.palette}
        label={draft.ask === 'name' ? 'Name' : 'Folder'}
        value={second}
        onChange={(value) => {
          setSecond(value)
          setProblem(null)
        }}
        onCancel={() => {
          setDraft(null)
          setProblem(null)
        }}
        onSubmit={() => {
          if (!name) return setProblem('Type a name, such as work.')
          try {
            props.onAdded(services.addInstance({ name, configDir: folder }), name)
          } catch (error) {
            setProblem(error instanceof UserError ? error.message : String(error))
          }
        }}
        note={draft.ask === 'name' ? 'It can be renamed later, under Manage on its page.' : about}
        {...(problem ? { error: printable(problem) } : {})}
      />
    </Dialog>
  )
}
