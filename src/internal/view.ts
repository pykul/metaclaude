// What the plugin's mod asks the binary for. The mod draws the pane and the
// row under the prompt, and it cannot read another instance's files or parse
// a transcript, so it runs these and shows the answers. Every answer is JSON.
//
// Anything in the session that can run a command can run these too, with the
// launch ID from its environment. So every rule is enforced here and not in
// the mod: a request can only reach assets of instances that share with the
// session's own.

import type { InstanceInfo, Item } from '../../plugin/hooks/browser/core.ts'
import { archiveTranscript } from '../assets/archive.ts'
import { compactRequest, saveSummary } from '../assets/compact.ts'
import { listAssets } from '../assets/list.ts'
import { isPinned, loadPins, savePins, withoutPin, withPin } from '../assets/pins.ts'
import { parseAsset } from '../assets/resolve.ts'
import { type Asset, assetId, assetKey, sameAsset } from '../assets/types.ts'
import { UserError } from '../errors.ts'
import {
  type Config,
  changeInstance,
  findInstance,
  type Instance,
  loadConfig,
  saveConfig,
} from '../instances/config.ts'
import { type LaunchRecord, loadLaunch, runFolder, saveLaunch } from '../launch/launches.ts'
import {
  attachmentsOf,
  canReach,
  indexText,
  linkedNote,
  memoFor,
  skillsText,
  stage,
} from '../launch/staging.ts'
import { standaloneLaunch } from '../launch/standalone.ts'
import { type Env, mclaudeHome } from '../paths.ts'
import { printable } from '../table.ts'
import { childrenOf, describe, instancesOf, readOf, searchOf, type Viewer } from './browse.ts'

/** One asset as the pane shows it. */
export type ViewItem = Item

/** How long a search may read. The quick kinds are small files, conversations are not. */
const SEARCH_BUDGET_MS = { quick: 3000, conversations: 7000 }

export interface ViewState {
  instance: string
  incognito: boolean
  /** What this session has attached, pins included. */
  attached: ViewItem[]
  /** The index of attached conversations, as the model gets it. */
  index: string
  /** Problems to show, such as an attachment that no longer exists. */
  notes: string[]
  /** The instances the session can attach from, with what each holds. In a full view only. */
  instances?: InstanceInfo[]
  /** The text of a memory file or summary that was just attached, for the model. */
  memo?: string
  /** What came along with it, in words for the person: `with the 6 memory files it links to`. */
  also?: string
  /** True when the attached skills changed, so the session has to load its skills again. */
  reloadSkills?: true
}

interface Context {
  home: string
  env: Env
  config: Config
  launch: LaunchRecord
  instance: Instance
}

/** The session as a viewer of the browser: what it reaches, and what it has attached. */
function viewerOf(context: Context): Viewer {
  const { home, env, launch, instance } = context
  // A session without a launcher sees its own instance, and pins of nothing else.
  const config = launch.standalone ? { ...context.config, instances: [instance] } : context.config
  const pins = launch.incognito ? [] : loadPins(home)
  return {
    config,
    home,
    env,
    instance: instance.name,
    attached: attachmentsOf(config, home, launch),
    pins: launch.standalone ? pins.filter((pin) => pin.asset.instance === instance.name) : pins,
    // Inside the launch's folder: read by the session, removed with it.
    room: `${runFolder(home, launch.id)}/reading`,
  }
}

function contextOf(shell: Env, launchId: string, sessionId: string, cwd: string): Context {
  // The mod of a session that Metaclaude did not start names its session, not a launch.
  if (!launchId && sessionId) {
    const own = standaloneLaunch(shell, sessionId, cwd, true)
    if (!own)
      throw new UserError('Metaclaude could not work out which instance this session runs in.')
    return {
      home: own.home,
      env: shell,
      config: own.config,
      launch: own.record,
      instance: own.instance,
    }
  }
  const home = mclaudeHome(shell)
  const config = loadConfig(home, shell)
  const launch = loadLaunch(home, launchId)
  if (!launch) throw new UserError('This session was not started by Metaclaude.')
  const instance = findInstance(config, launch.instance)
  if (!instance) throw new UserError(`Instance "${launch.instance}" is no longer set up.`)
  return { home, env: shell, config, launch, instance }
}

/** Finds the asset a request names, and refuses one the session's instance may not reach. */
function reachable(context: Context, text: string): Asset {
  if (!text) throw new UserError('Name an item.')
  const asset = parseAsset(text, context.config, context.home)
  if (context.launch.standalone && asset.ref.instance !== context.instance.name) {
    throw new UserError(
      `This session has the library of instance "${context.instance.name}" only. To use another instance's items, start the session with: mclaude ${context.instance.name}`,
    )
  }
  if (!canReach(context.config, asset.ref.instance, context.instance.name)) {
    throw new UserError('One of these two instances is isolated, so nothing passes between them.')
  }
  return asset
}

/** How often a running mod's report is written down. Once a day is enough to know that it loads. */
const MOD_SEEN_EVERY_MS = 24 * 60 * 60 * 1000

/** Runs one request from the mod and returns the JSON to print. */
export async function viewCommand(
  args: readonly string[],
  shell: Env,
  stdin: string,
): Promise<string> {
  const [action, ...rest] = args
  const options = parse(rest)
  const context = contextOf(shell, options.launch, options.session, options.cwd)
  switch (action) {
    case 'mod-loaded': {
      // The mod runs only in a real session, so this is how mclaude learns that it loads.
      const policy = context.instance.policy
      const seen = policy?.modSeenAt ? Date.parse(policy.modSeenAt) : 0
      if (policy?.plugin && Date.now() - seen > MOD_SEEN_EVERY_MS) {
        const next = { ...policy, modSeenAt: new Date().toISOString() }
        saveConfig(
          context.home,
          changeInstance(
            loadConfig(context.home, shell),
            context.instance.name,
            { policy: next },
            context.home,
          ),
        )
      }
      return JSON.stringify(await stateOf(context, false))
    }
    case 'state':
      return JSON.stringify(await stateOf(context, false))
    case 'view':
      return JSON.stringify(await stateOf(context, true))
    case 'children':
      return JSON.stringify(
        await childrenOf(viewerOf(context), {
          instance: options.instance,
          kind: options.kind,
          folder: options.folder,
          from: options.from,
        }),
      )
    case 'read':
      return JSON.stringify(
        await readOf(viewerOf(context), options.asset, options.from, options.find),
      )
    case 'search': {
      // The mod searches in two requests, so that small files answer before conversations are read.
      const quick = options.kind !== 'transcript'
      return JSON.stringify(
        await searchOf(
          viewerOf(context),
          options.find,
          quick ? ['memory', 'skill', 'summary'] : ['transcript'],
          quick ? SEARCH_BUDGET_MS.quick : SEARCH_BUDGET_MS.conversations,
        ),
      )
    }
    case 'attach': {
      const asset = reachable(context, options.asset)
      const others = context.launch.attached.filter((item) => !sameAsset(item.asset, asset.ref))
      context.launch = {
        ...context.launch,
        attached: [...others, { asset: asset.ref, useFor: options.useFor }],
      }
      saveLaunch(context.home, context.launch)
      return JSON.stringify(withReload(await stateOf(context, false, asset), asset))
    }
    case 'detach': {
      const asset = reachable(context, options.asset)
      if (!context.launch.incognito && isPinned(loadPins(context.home), asset.ref)) {
        throw new UserError(
          `${assetId(asset.ref)} is pinned, so every session has it. Unpin it to take it out.`,
        )
      }
      const attached = context.launch.attached.filter((item) => !sameAsset(item.asset, asset.ref))
      context.launch = { ...context.launch, attached }
      saveLaunch(context.home, context.launch)
      return JSON.stringify(withReload(await stateOf(context, false), asset))
    }
    case 'pin':
    case 'unpin': {
      const asset = reachable(context, options.asset)
      const pins = loadPins(context.home)
      const wasPinned = isPinned(pins, asset.ref)
      savePins(
        context.home,
        action === 'pin'
          ? withPin(pins, asset.ref, options.useFor, new Date())
          : withoutPin(pins, asset.ref),
      )
      return JSON.stringify(
        withReload(
          await stateOf(context, false, action === 'pin' && !wasPinned ? asset : undefined),
          asset,
        ),
      )
    }
    case 'archive':
      return JSON.stringify({
        path: archiveTranscript(context.home, reachable(context, options.asset)),
      })
    case 'compact-request':
      return JSON.stringify(await compactRequest(reachable(context, options.asset)))
    case 'save-summary': {
      const asset = reachable(context, options.asset)
      saveSummary(context.home, asset, stdin, new Date())
      const summary = {
        kind: 'summary',
        instance: asset.ref.instance,
        name: asset.ref.name,
      } as const
      return JSON.stringify({ id: assetKey(summary), display: assetId(summary) })
    }
    default:
      throw new UserError(`Unknown request: ${action ?? '(none)'}`)
  }
}

/**
 * Claude Code loads a plugin's skills when a session starts. After a skill
 * was attached or taken out, the mod has to ask it to load them again.
 */
function withReload(state: ViewState, changed: Asset): ViewState {
  return changed.ref.kind === 'skill' ? { ...state, reloadSkills: true } : state
}

interface Options {
  launch: string
  /** In place of a launch, for a session that Metaclaude did not start: its ID and its folder. */
  session: string
  cwd: string
  asset: string
  useFor: string
  /** For `children`: whose assets, of which kind, in which folder, after how many. */
  instance: string
  kind: string
  folder: string
  from: number
  /** For `read` and `search`: the text to look for. */
  find: string
}

function parse(args: readonly string[]): Options {
  const options: Options = {
    launch: '',
    session: '',
    cwd: '',
    asset: '',
    useFor: '',
    instance: '',
    kind: '',
    folder: '',
    from: 0,
    find: '',
  }
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string
    const value = () => args[++index] ?? ''
    if (arg === '--launch') options.launch = value()
    else if (arg === '--session') options.session = value()
    else if (arg === '--cwd') options.cwd = value()
    else if (arg === '--use-for') options.useFor = value()
    else if (arg === '--instance') options.instance = value()
    else if (arg === '--kind') options.kind = value()
    else if (arg === '--folder') options.folder = value()
    else if (arg === '--from') options.from = Math.max(0, Number.parseInt(value(), 10) || 0)
    else if (arg === '--find') options.find = value()
    else options.asset = arg
  }
  return options
}

/**
 * Stages what is attached now, and describes it. With `full`, also names the
 * instances the session can attach from. With `added`, the answer carries
 * that asset's text for the model, when it is a memory file or a summary.
 */
async function stateOf(context: Context, full: boolean, added?: Asset): Promise<ViewState> {
  const { home, config, launch, instance } = context
  const staging = await stage(config, home, launch)
  const viewer = viewerOf(context)

  // An attached conversation older than the ones a list shows is still attached.
  const attachedAssets = viewer.attached.flatMap((item) => {
    const owner = findInstance(config, item.asset.instance)
    const found = owner
      ? listAssets(owner, item.asset.kind, home).find((asset) => asset.ref.name === item.asset.name)
      : undefined
    return found ? [found] : []
  })

  const state: ViewState = {
    instance: instance.name,
    incognito: launch.incognito,
    attached: await describe(viewer, attachedAssets),
    index: indexText(staging.transcripts, instance),
    notes: staging.notes.map((note) => printable(note)),
  }
  if (full) state.instances = instancesOf(viewer)
  let memo = added ? memoFor(staging, added) : ''
  // No flag gave this session a plugin for attached skills, so the model is told where one is.
  if (launch.standalone && added?.ref.kind === 'skill') {
    memo = skillsText(staging.skills.filter((skill) => sameAsset(skill.ref, added.ref)))
  }
  if (memo) state.memo = memo
  const linked = added
    ? (staging.memory.find((item) => sameAsset(item.ref, added.ref))?.linked.length ?? 0)
    : 0
  if (linked > 0) state.also = linkedNote(linked)
  return state
}
