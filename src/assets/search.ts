// Free-text search over assets: by name, by ID, and by what they hold.
//
// Case is ignored. A match in the name or the ID comes first, then a match in
// the content, each in the order the assets were given, which for
// conversations is newest first. A match in the content carries a few words
// around it, so a list can show why the asset is there.
//
// What counts as the content of a conversation is what was said: its name,
// what the user typed and what Claude answered. A transcript is mostly Claude
// Code's own bookkeeping, and a search over all of it would match the system
// prompt. A subagent's messages and tool output are left out, as they are in
// a search copy.

import { closeSync, openSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { parseEntry, readLines } from '../transcript/index.ts'
import type { Asset } from './types.ts'

export interface Found {
  asset: Asset
  /** A few words around the match, when it is in the content and not in the name. */
  snippet?: string
}

export interface SearchResult {
  found: Found[]
  /** True when the search stopped at `limit` matches: there may be more. */
  more: boolean
  /** How many assets were read before the time was up, when not all were. */
  searched?: number
}

export interface SearchOptions {
  /** The most matches to return. */
  limit: number
  /** How long the search may read content, in milliseconds. Names are always checked. */
  budgetMs: number
  /** The clock, for tests. */
  now?: () => number
}

/** The most of one memory file, summary or skill that is read for a search. */
const FILE_BYTES = 2 * 1024 * 1024
const SNIPPET_BEFORE = 30
const SNIPPET_LENGTH = 90

/** Searches the given assets. An empty text finds nothing. */
export async function searchAssets(
  assets: readonly Asset[],
  text: string,
  options: SearchOptions,
): Promise<SearchResult> {
  const query = text.trim().toLowerCase()
  if (!query) return { found: [], more: false }
  const now = options.now ?? Date.now
  const deadline = now() + options.budgetMs

  const byName: Found[] = []
  const rest: Asset[] = []
  for (const asset of assets) {
    if (`${asset.ref.name} ${asset.label}`.toLowerCase().includes(query)) byName.push({ asset })
    else rest.push(asset)
  }
  if (byName.length >= options.limit) {
    return { found: byName.slice(0, options.limit), more: true }
  }

  const byContent: Found[] = []
  let read = 0
  for (const asset of rest) {
    if (byName.length + byContent.length >= options.limit) {
      return { found: [...byName, ...byContent], more: true }
    }
    if (now() > deadline) {
      return { found: [...byName, ...byContent], more: false, searched: byName.length + read }
    }
    read++
    try {
      const snippet =
        asset.ref.kind === 'transcript'
          ? await findInTranscript(asset.path, query)
          : findInText(readHead(contentFile(asset)), query)
      if (snippet !== null) byContent.push(snippet ? { asset, snippet } : { asset })
    } catch {
      // An asset that cannot be read does not match.
    }
  }
  return { found: [...byName, ...byContent], more: false }
}

/** The file that holds an asset's text: the asset itself, or a skill's `SKILL.md`. */
function contentFile(asset: Asset): string {
  return asset.ref.kind === 'skill' ? join(asset.path, 'SKILL.md') : asset.path
}

function readHead(path: string): string {
  const file = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(FILE_BYTES)
    return buffer.toString('utf8', 0, readSync(file, buffer, 0, FILE_BYTES, 0))
  } finally {
    closeSync(file)
  }
}

/** The words around the first place `query` is in `text`, or null when it is not there. */
export function findInText(text: string, query: string): string | null {
  const at = text.toLowerCase().indexOf(query)
  if (at === -1) return null
  const from = Math.max(0, at - SNIPPET_BEFORE)
  const piece = text
    .slice(from, from + SNIPPET_LENGTH)
    .replace(/\s+/g, ' ')
    .trim()
  return `${from > 0 ? '…' : ''}${piece}${from + SNIPPET_LENGTH < text.length ? '…' : ''}`
}

/**
 * Looks for `query` in what a conversation says. A line is parsed only when
 * the text is somewhere in it, which leaves most of a transcript unparsed.
 */
async function findInTranscript(path: string, query: string): Promise<string | null> {
  // The text as it stands inside a JSON string, where a quote or a line break is escaped.
  const raw = JSON.stringify(query).slice(1, -1)
  for await (const line of readLines(path)) {
    if (!line.toLowerCase().includes(raw)) continue
    const entry = parseEntry(line)
    if (!entry || entry.sidechain) continue
    const said =
      entry.kind === 'title'
        ? entry.title
        : entry.kind === 'assistant'
          ? entry.text
          : entry.kind === 'user' && entry.role === 'prompt'
            ? entry.text
            : ''
    const snippet = said ? findInText(said, query) : null
    if (snippet !== null) return snippet
  }
  return null
}
