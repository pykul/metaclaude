// The assets of every instance, described for a list.

import type { Config } from '../instances/config.ts'
import { describeSessions } from '../sessions/describe.ts'
import { isArchived, retentionDays, retentionWarning } from './archive.ts'
import { listAssets } from './list.ts'
import { isPinned, loadPins } from './pins.ts'
import { formatSize } from './resolve.ts'
import { ASSET_KINDS, type Asset, assetId, assetKey } from './types.ts'

export interface OverviewItem {
  /** The asset, exactly: `<instance>/<kind>/<name>` with a session ID in full. */
  id: string
  /** The same for people, with a session ID cut short. */
  display: string
  kind: string
  instance: string
  label: string
  /** A size for display, such as `5.0 KB`. */
  size: string
  /** The day it last changed. */
  date: string
  pinned: boolean
  /** What its pin says to use it for, if it is pinned. */
  useFor: string
  archived: boolean
  /** A warning to show with it, such as a conversation about to be deleted. */
  warning?: string
}

/** How many of an instance's newest conversations a list offers. */
export const TRANSCRIPTS_OFFERED = 15

/** Gives conversations their session names, with the short ID in front. */
export async function withNames(assets: readonly Asset[], home?: string): Promise<Asset[]> {
  const transcripts = assets.filter((asset) => asset.ref.kind === 'transcript')
  if (transcripts.length === 0) return [...assets]
  const described = await describeSessions(
    transcripts.map((asset) => ({
      instance: asset.ref.instance,
      sessionId: asset.ref.name,
      project: '',
      path: asset.path,
      modified: asset.modified,
      size: asset.size,
    })),
    home,
  )
  const names = new Map(
    transcripts.map((asset, index) => [asset, described[index]?.summary?.label || '(no name)']),
  )
  return assets.map((asset) => {
    const name = names.get(asset)
    return name === undefined ? asset : { ...asset, label: `${asset.ref.name.slice(0, 8)} ${name}` }
  })
}

/** Every asset of the given instances: conversations first, newest first, then the rest. */
export async function overview(
  config: Config,
  home: string,
  instances: readonly string[],
  now: Date,
): Promise<OverviewItem[]> {
  const pins = loadPins(home)
  const assets: Asset[] = []
  for (const kind of ASSET_KINDS) {
    for (const instance of config.instances) {
      if (!instances.includes(instance.name)) continue
      const found = listAssets(instance, kind, home)
      assets.push(...(kind === 'transcript' ? found.slice(0, TRANSCRIPTS_OFFERED) : found))
    }
  }
  const named = await withNames(assets, home)
  return named.map((asset) => {
    const owner = config.instances.find((instance) => instance.name === asset.ref.instance)
    const archived = isArchived(home, asset)
    const warning = owner && !archived ? retentionWarning(asset, retentionDays(owner), now) : null
    const pin = pins.find(
      (item) =>
        item.asset.kind === asset.ref.kind &&
        item.asset.instance === asset.ref.instance &&
        item.asset.name === asset.ref.name,
    )
    return {
      id: assetKey(asset.ref),
      display: assetId(asset.ref),
      kind: asset.ref.kind,
      instance: asset.ref.instance,
      label: asset.label,
      size: formatSize(asset.size),
      date: new Date(asset.modified).toISOString().slice(0, 10),
      pinned: isPinned(pins, asset.ref),
      useFor: pin?.useFor ?? '',
      archived,
      ...(warning ? { warning } : {}),
    }
  })
}
