// An item of the library: something one instance has that another session
// can use. A memory file, a skill, a conversation, or the summary of one.
//
// In code and in stored files an item is an "asset" and a conversation is a
// "transcript": pins and the plugin hold those words. What a person reads and
// types says "item" and "conversation". docs/design/spec.md has the words, under "Words".

export type AssetKind = 'memory' | 'skill' | 'transcript' | 'summary'

export const ASSET_KINDS: readonly AssetKind[] = ['transcript', 'summary', 'skill', 'memory']

/** Points at an asset without holding it. This is what a pin stores. */
export interface AssetRef {
  kind: AssetKind
  /** The instance the asset belongs to. */
  instance: string
  /**
   * memory: the file's path inside the config folder, such as `CLAUDE.md`.
   * skill: the skill's folder name. transcript and summary: the full session ID.
   */
  name: string
}

/** An asset that was found on disk. */
export interface Asset {
  ref: AssetRef
  /** What to show for it. */
  label: string
  /** Where it is: a file, or for a skill its folder. */
  path: string
  /** Bytes. For a memory file or a summary this is what attaching adds to the context. */
  size: number
  /** Last change, in milliseconds. */
  modified: number
  /** True for a transcript that only exists in mclaude's archive any more. */
  archived?: boolean
}

/**
 * The exact text form of a reference, with a session ID in full. This is what
 * mclaude's own parts pass to each other, so two sessions whose IDs start
 * alike are never confused.
 */
export function assetKey(ref: AssetRef): string {
  return `${ref.instance}/${ref.kind}/${ref.name}`
}

/** How each kind is written for people. Only a conversation differs from its name in code. */
const WRITTEN: Readonly<Record<AssetKind, string>> = {
  transcript: 'conversation',
  summary: 'summary',
  skill: 'skill',
  memory: 'memory',
}

/** The kinds as people write them, in the order lists show them. */
export const WRITTEN_KINDS: readonly string[] = ASSET_KINDS.map((kind) => WRITTEN[kind])

/** A kind as a person reads it: `conversation`, `summary`, `skill` or `memory`. */
export function writtenKind(kind: AssetKind): string {
  return WRITTEN[kind]
}

/**
 * A kind as a person typed it. `transcript` is read as well as `conversation`:
 * it is the kind's name in code, in what the plugin sends and in what a pin stores.
 */
export function readKind(word: string): AssetKind | undefined {
  if (word === 'conversation') return 'transcript'
  return ASSET_KINDS.find((kind) => kind === word)
}

/**
 * An item as people write it: `<instance>/<kind>/<name>`, with a session ID
 * cut to its first eight characters, such as `work/conversation/3f2a91c4`.
 */
export function assetId(ref: AssetRef): string {
  const name = ref.kind === 'transcript' || ref.kind === 'summary' ? ref.name.slice(0, 8) : ref.name
  return `${ref.instance}/${writtenKind(ref.kind)}/${name}`
}

export function sameAsset(a: AssetRef, b: AssetRef): boolean {
  return a.kind === b.kind && a.instance === b.instance && a.name === b.name
}
