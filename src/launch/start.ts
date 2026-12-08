// "New session with this attached": what the screens need to know about a
// conversation before they offer to start a session with it. The launch
// itself is the one `mclaude <instance> --attach <conversation>` makes.

import type { Asset } from '../assets/types.ts'
import { assetId, assetKey } from '../assets/types.ts'
import { UserError } from '../errors.ts'
import type { Config } from '../instances/config.ts'
import { canReach } from './staging.ts'

export interface Startable {
  /** The conversation exactly, as `--attach` reads it. */
  attach: string
  /** The same for people, as `work/conversation/3f2a91c4`. */
  display: string
  label: string
  /** The conversation's own instance. */
  instance: string
  /** The instances a session can start in with it attached: its own first, then those that share with it. */
  instances: { name: string; folder: string }[]
  /** The instances that are left out, because one of the two is isolated. */
  notOffered: string[]
  /** The folder the conversation ran in, when it is still there. The session starts in it. */
  folder?: string
  /** The folder the conversation ran in, when it is gone. */
  gone?: string
  /** The folder `mclaude` was typed in: where the session starts when the other one is gone. */
  here: string
}

/**
 * Where a new session can start with `asset` attached.
 *
 * @param said what the conversation says of itself: its name, and the folder it ran in
 * @param isThere whether a folder exists
 * @param here the folder `mclaude` was typed in
 */
export function startableOf(
  config: Config,
  asset: Asset,
  said: { label?: string; ran?: string },
  isThere: (folder: string) => boolean,
  here: string,
): Startable {
  if (asset.ref.kind !== 'transcript') {
    throw new UserError(`${assetId(asset.ref)} is not a conversation.`)
  }
  const own = config.instances.find((instance) => instance.name === asset.ref.instance)
  if (!own) throw new UserError(`There is no instance "${asset.ref.instance}".`)
  const others = config.instances.filter((instance) => instance.name !== own.name)
  const shares = (name: string) => canReach(config, own.name, name)
  return {
    attach: assetKey(asset.ref),
    display: assetId(asset.ref),
    label: said.label || asset.label,
    instance: own.name,
    instances: [own, ...others.filter((instance) => shares(instance.name))].map((instance) => ({
      name: instance.name,
      folder: instance.configDir,
    })),
    notOffered: others
      .filter((instance) => !shares(instance.name))
      .map((instance) => instance.name),
    ...(said.ran === undefined
      ? {}
      : isThere(said.ran)
        ? { folder: said.ran }
        : { gone: said.ran }),
    here,
  }
}
