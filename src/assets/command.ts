// `mclaude library`, `pin`, `unpin`, `pins`, `archive` and `summarize`: the
// plain form of the library screen.

import { UserError } from '../errors.ts'
import type { CommandContext } from '../instances/command.ts'
import { type Config, loadConfig, requireInstance } from '../instances/config.ts'
import { findClaude } from '../launch/run.ts'
import { linkedCount } from '../launch/staging.ts'
import { COMMAND, PRODUCT } from '../names.ts'
import { mclaudeHome, tildePath } from '../paths.ts'
import { describeSessions } from '../sessions/describe.ts'
import { clip, formatTable, formatTime } from '../table.ts'
import { archiveTranscript } from './archive.ts'
import { compactRequest, compactWithClaude, saveSummary } from './compact.ts'
import { listAssets } from './list.ts'
import { isPinned, loadPins, type Pin, savePins, withoutPin, withPin } from './pins.ts'
import { findAsset, formatSize, parseAsset } from './resolve.ts'
import {
  ASSET_KINDS,
  type Asset,
  type AssetKind,
  assetId,
  assetKey,
  readKind,
  WRITTEN_KINDS,
} from './types.ts'

export const LIBRARY_USAGE = `Usage:
  ${COMMAND} library [<instance>] [--kind ${WRITTEN_KINDS.join('|')}] [-n <count>]
      List the library: what your instances hold that a session can use.
      Conversations are listed newest first, 10 for each instance unless you
      ask for more.
  ${COMMAND} pin <item> [--use-for <what Claude should use it for>]
      Attach an item in every session, from now on.
  ${COMMAND} unpin <item>
  ${COMMAND} pins
      List the pins.
  ${COMMAND} archive <conversation>
      Keep a copy in ${PRODUCT}'s own folder, out of reach of Claude Code's cleanup.
  ${COMMAND} summarize <conversation>
      Write a summary of it with a small model, billed to its own instance.
      The summary becomes an item that you can pin or attach.

An item is the start of a session ID, such as 3f2a, or <instance>/<kind>/<name>
as "${COMMAND} library" prints it, such as work/conversation/3f2a91c4.

What a pin costs in every session:
  a memory file or a summary   its full size, added to the context
  a skill                      one description line, until it is used
  a conversation               one line, plus each search that reads it`

const TRANSCRIPTS_SHOWN = 10
const LABEL_WIDTH = 60

export async function libraryCommand(args: readonly string[], { shell, out }: CommandContext) {
  let instanceName: string | undefined
  let kind: AssetKind | undefined
  let count = TRANSCRIPTS_SHOWN
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string
    if (arg === '--help' || arg === '-h') return out(LIBRARY_USAGE)
    if (arg === '--kind') {
      kind = readKind(args[++index] ?? '')
      if (!kind) throw new UserError(`--kind takes one of: ${WRITTEN_KINDS.join(', ')}`)
    } else if (arg === '-n') {
      count = Number.parseInt(args[++index] ?? '', 10)
      if (!Number.isInteger(count) || count < 1) throw new UserError('-n needs a number above 0.')
    } else if (arg === '--all') {
      count = Number.POSITIVE_INFINITY
    } else if (arg.startsWith('-') || instanceName !== undefined) {
      throw new UserError(`Unknown argument: ${arg}\n\n${LIBRARY_USAGE}`)
    } else {
      instanceName = arg
    }
  }

  const home = mclaudeHome(shell)
  const config = loadConfig(home, shell)
  const pins = loadPins(home)
  const instances = instanceName ? [requireInstance(config, instanceName)] : config.instances
  const rows = [['ITEM', 'SIZE', 'CHANGED', 'PINNED', 'WHAT']]
  for (const instance of instances) {
    for (const each of kind ? [kind] : ASSET_KINDS) {
      let assets = listAssets(instance, each, home)
      if (each === 'transcript') assets = await labelled(assets.slice(0, count))
      for (const asset of assets) {
        rows.push([
          assetId(asset.ref),
          formatSize(asset.size),
          formatTime(new Date(asset.modified)),
          isPinned(pins, asset.ref) ? 'pinned' : '',
          clip(asset.label + (asset.archived ? ' (archived)' : ''), LABEL_WIDTH),
        ])
      }
    }
  }
  if (rows.length === 1) return out('Nothing found.')
  for (const line of formatTable(rows)) out(line)
  out('')
  out(`Attach one in every session: ${COMMAND} pin <ITEM>`)
}

/** Gives conversations their session names, which only the files themselves hold. */
async function labelled(assets: Asset[]): Promise<Asset[]> {
  if (!assets.some((asset) => asset.ref.kind === 'transcript')) return assets
  const described = await describeSessions(
    assets.map((asset) => ({
      instance: asset.ref.instance,
      sessionId: asset.ref.name,
      project: '',
      path: asset.path,
      modified: asset.modified,
      size: asset.size,
    })),
  )
  return assets.map((asset, index) =>
    asset.ref.kind === 'transcript'
      ? { ...asset, label: described[index]?.summary?.label || '(no name)' }
      : asset,
  )
}

export async function pinCommand(args: readonly string[], { shell, out }: CommandContext) {
  let useFor = ''
  const words: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string
    if (arg === '--help' || arg === '-h') return out(LIBRARY_USAGE)
    if (arg === '--use-for') useFor = args[++index] ?? ''
    else if (arg.startsWith('-')) throw new UserError(`Unknown option: ${arg}\n\n${LIBRARY_USAGE}`)
    else words.push(arg)
  }
  if (words.length !== 1) throw new UserError(LIBRARY_USAGE)

  const home = mclaudeHome(shell)
  const config = loadConfig(home, shell)
  const asset = parseAsset(words[0] as string, config, home)
  savePins(home, withPin(loadPins(home), asset.ref, useFor, new Date()))
  const [named] = await labelled([asset])
  out(`Pinned ${assetId(asset.ref)}: ${named?.label ?? asset.label}`)
  out(costLine(asset))
  const linked = linkedCount(config, asset)
  if (linked > 0) {
    out(
      linked === 1
        ? 'It links to 1 other memory file. A session reads that one when it needs it.'
        : `It links to ${linked} other memory files. A session reads one of them when it needs it.`,
    )
  }
  const others = receivers(config, asset)
  if (others) out(others)
}

function costLine(asset: Asset): string {
  switch (asset.ref.kind) {
    case 'memory':
    case 'summary':
      return `Every session gets its full text: ${formatSize(asset.size)} of context.`
    case 'skill':
      return 'Every session can call it. It costs one description line until it is used.'
    case 'transcript':
      return 'Every session gets one line for it, and searches the conversation when it needs to.'
  }
}

/** Says which instances a pin does not reach, when one of them is isolated. */
function receivers(config: Config, asset: Asset): string | null {
  const owner = config.instances.find((instance) => instance.name === asset.ref.instance)
  const closed = config.instances.filter(
    (instance) => instance.name !== asset.ref.instance && (instance.isolated || owner?.isolated),
  )
  if (closed.length === 0) return null
  if (owner?.isolated) {
    return `It stays in "${owner.name}", which is isolated. See: ${COMMAND} instances`
  }
  const names = closed.map((instance) => `"${instance.name}"`).join(', ')
  return `It does not reach ${names}: ${closed.length === 1 ? 'that instance is' : 'those instances are'} isolated. See: ${COMMAND} instances`
}

export async function unpinCommand(args: readonly string[], { shell, out }: CommandContext) {
  if (args.length !== 1 || args[0]?.startsWith('-')) throw new UserError(LIBRARY_USAGE)
  const home = mclaudeHome(shell)
  const config = loadConfig(home, shell)
  const pins = loadPins(home)
  // A pin can outlive its item, so the text is first matched against the pins
  // themselves, in each form an item is written in: as lists print it, and with
  // `transcript` for `conversation`, the session ID short or in full.
  const byText = pins.find(
    (pin) =>
      assetId(pin.asset) === args[0] ||
      assetKey({ ...pin.asset, name: pin.asset.name.slice(0, 8) }) === args[0] ||
      assetKey(pin.asset) === args[0],
  )
  const ref = byText?.asset ?? parseAsset(args[0] as string, config, home).ref
  if (!isPinned(pins, ref))
    throw new UserError(`${assetId(ref)} is not pinned. See: ${COMMAND} pins`)
  savePins(home, withoutPin(pins, ref))
  out(`Unpinned ${assetId(ref)}.`)
}

export async function pinsCommand(_args: readonly string[], { shell, out }: CommandContext) {
  const home = mclaudeHome(shell)
  const config = loadConfig(home, shell)
  const pins = loadPins(home)
  if (pins.length === 0) {
    out(`Nothing is pinned. Pin an item with: ${COMMAND} pin <item>`)
    return
  }
  const rows = [['ITEM', 'SIZE', 'USE FOR', 'WHAT']]
  for (const pin of pins) rows.push(await pinRow(pin, config, home))
  for (const line of formatTable(rows)) out(line)
}

async function pinRow(pin: Pin, config: Config, home: string): Promise<string[]> {
  const found = findAsset(config, home, pin.asset)
  const [asset] = found ? await labelled([found]) : []
  return [
    assetId(pin.asset),
    asset ? formatSize(asset.size) : '',
    clip(pin.useFor, 40),
    asset ? clip(asset.label, LABEL_WIDTH) : 'gone: the file is no longer there',
  ]
}

export async function archiveCommand(args: readonly string[], { shell, out }: CommandContext) {
  if (args.length !== 1 || args[0]?.startsWith('-')) throw new UserError(LIBRARY_USAGE)
  const home = mclaudeHome(shell)
  const config = loadConfig(home, shell)
  const asset = parseAsset(args[0] as string, config, home)
  const path = archiveTranscript(home, asset)
  out(`Archived ${assetId(asset.ref)} to ${tildePath(path, shell)}.`)
  out(
    'It stays there after Claude Code deletes the original, and it can still be pinned and attached.',
  )
}

const COMPACT_TIMEOUT_MS = 5 * 60 * 1000

export async function summarizeCommand(
  args: readonly string[],
  { shell, cwd, out }: CommandContext,
) {
  if (args.length !== 1 || args[0]?.startsWith('-')) throw new UserError(LIBRARY_USAGE)
  const home = mclaudeHome(shell)
  const config = loadConfig(home, shell)
  const asset = parseAsset(args[0] as string, config, home)
  const instance = requireInstance(config, asset.ref.instance)
  out(
    `Writing a summary of ${assetId(asset.ref)} with a small model, in instance "${instance.name}"…`,
  )
  const request = await compactRequest(asset)
  const text = await compactWithClaude(
    request,
    instance,
    shell,
    findClaude(shell, cwd),
    COMPACT_TIMEOUT_MS,
  )
  saveSummary(home, asset, text, new Date())
  const id = assetId({ kind: 'summary', instance: asset.ref.instance, name: asset.ref.name })
  out(`Saved as ${id}. Attach it in every session with: ${COMMAND} pin ${id}`)
}
