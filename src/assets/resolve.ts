// From what the user typed to an asset on disk, and from a stored reference
// back to the asset as it is now.

import { UserError } from '../errors.ts'
import { type Config, findInstance, type Instance, requireInstance } from '../instances/config.ts'
import { COMMAND } from '../names.ts'
import { isShortId, matchShortId } from '../sessions/index.ts'
import { listAssets, listSummaries, listTranscripts } from './list.ts'
import { type Asset, type AssetRef, assetId, readKind, writtenKind } from './types.ts'

/** Finds the asset a stored reference points at. Undefined when it is gone. */
export function findAsset(config: Config, home: string, ref: AssetRef): Asset | undefined {
  const instance = findInstance(config, ref.instance)
  if (!instance) return undefined
  return listAssets(instance, ref.kind, home).find((asset) => asset.ref.name === ref.name)
}

/**
 * Reads an item as the commands accept it:
 * - the start of a session ID, for a conversation in any instance
 * - `<instance>/<kind>/<name>`, as `mclaude library` prints it. A conversation
 *   may be written `conversation` or, as code and stored files have it, `transcript`.
 */
export function parseAsset(text: string, config: Config, home: string): Asset {
  if (isShortId(text)) return oneSession(text, config.instances, home, 'transcript')

  const [instanceName, word, ...rest] = text.split('/')
  const name = rest.join('/')
  const kind = word === undefined ? undefined : readKind(word)
  if (!instanceName || !kind || !name) {
    throw new UserError(
      `"${text}" does not name an item of the library. Use the start of a session ID, or <instance>/<kind>/<name> ` +
        `as listed by: ${COMMAND} library`,
    )
  }
  const instance = requireInstance(config, instanceName)
  if (kind === 'transcript' || kind === 'summary') return oneSession(name, [instance], home, kind)

  const asset = listAssets(instance, kind, home).find((item) => item.ref.name === name)
  if (!asset) {
    throw new UserError(
      `Instance "${instanceName}" has no ${writtenKind(kind)} named "${name}". See: ${COMMAND} library ${instanceName}`,
    )
  }
  return asset
}

function oneSession(
  prefix: string,
  instances: readonly Instance[],
  home: string,
  kind: 'transcript' | 'summary',
): Asset {
  if (!isShortId(prefix)) {
    throw new UserError(`"${prefix}" is not the start of a session ID.`)
  }
  const all = instances.flatMap((instance) =>
    kind === 'transcript' ? listTranscripts(instance, home) : listSummaries(instance, home),
  )
  const ids = all.map((asset) => ({
    instance: asset.ref.instance,
    sessionId: asset.ref.name,
    project: '',
    path: asset.path,
    modified: asset.modified,
    size: asset.size,
  }))
  const matches = matchShortId(ids, prefix)
  if (matches.length === 0) {
    throw new UserError(
      kind === 'transcript'
        ? `No session ID starts with "${prefix}". See: ${COMMAND} sessions`
        : `No summary exists for a session that starts with "${prefix}". Make one with: ${COMMAND} summarize ${prefix}`,
    )
  }
  if (matches.length > 1) {
    const listed = matches.map(
      (match) => `  ${match.instance}/${writtenKind(kind)}/${match.sessionId}`,
    )
    throw new UserError(
      `"${prefix}" is the start of ${matches.length} session IDs. Type more of the one you mean:\n${listed.join('\n')}`,
    )
  }
  const match = matches[0] as (typeof matches)[number]
  return all.find(
    (asset) => asset.ref.instance === match.instance && asset.ref.name === match.sessionId,
  ) as Asset
}

/** A size for a list: bytes, KB or MB. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export { assetId }
