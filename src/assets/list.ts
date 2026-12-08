// Finding the assets of an instance on disk.
//
// Memory and skills sit where Claude Code documents them. Transcripts come
// from the session index. Summaries and archived transcripts are mclaude's
// own and sit in its folder.
// https://code.claude.com/docs/en/memory.md https://code.claude.com/docs/en/skills.md

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Instance } from '../instances/config.ts'
import { listSessionFiles, type SessionFile } from '../sessions/index.ts'
import type { Asset, AssetKind } from './types.ts'

const SUMMARIES = 'summaries'
const ARCHIVE = 'archive'
const TRANSCRIPT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i

/** Where mclaude keeps the summary of a session. */
export function summaryPath(home: string, instance: string, sessionId: string): string {
  return join(home, SUMMARIES, instance, `${sessionId}.md`)
}

/** Where mclaude keeps the archived copy of a transcript. */
export function archivePath(home: string, instance: string, project: string, sessionId: string) {
  return join(home, ARCHIVE, instance, project, `${sessionId}.jsonl`)
}

/** User instructions, rules, and the auto memory of every project. */
export function listMemory(instance: Instance): Asset[] {
  const root = instance.configDir
  const files = ['CLAUDE.md', ...markdownUnder(root, 'rules', 3)]
  for (const project of entries(join(root, 'projects'))) {
    files.push(...markdownUnder(root, join('projects', project, 'memory'), 1))
  }
  const assets: Asset[] = []
  for (const name of files) {
    const path = join(root, name)
    const stat = fileStat(path)
    if (!stat) continue
    assets.push({
      ref: { kind: 'memory', instance: instance.name, name },
      label: memoryLabel(name),
      path,
      size: stat.size,
      modified: stat.mtimeMs,
    })
  }
  return assets
}

/**
 * One memory file of an instance by its name, when the library lists it:
 * the user instructions, a rule, or a file of a project's auto memory.
 * It looks at that one path and reads no folder.
 */
export function memoryNamed(instance: Instance, name: string): Asset | undefined {
  const listed =
    name === 'CLAUDE.md' ||
    /^rules\/(?:[^/]+\/){0,2}[^/]+\.md$/.test(name) ||
    /^projects\/[^/]+\/memory\/[^/]+\.md$/.test(name)
  if (!listed || name.split('/').some((part) => part === '..' || part === '.')) return undefined
  const path = join(instance.configDir, name)
  const stat = fileStat(path)
  if (!stat) return undefined
  return {
    ref: { kind: 'memory', instance: instance.name, name },
    label: memoryLabel(name),
    path,
    size: stat.size,
    modified: stat.mtimeMs,
  }
}

function memoryLabel(name: string): string {
  if (name === 'CLAUDE.md') return 'CLAUDE.md (user instructions)'
  const parts = name.split('/')
  if (parts[0] === 'projects') return `${parts.slice(3).join('/')} (memory of ${parts[1]})`
  return name
}

/** Skills: one folder each, with a `SKILL.md`. The label carries the skill's description. */
export function listSkills(instance: Instance): Asset[] {
  const root = join(instance.configDir, 'skills')
  const assets: Asset[] = []
  for (const name of entries(root)) {
    const folder = join(root, name)
    const stat = fileStat(join(folder, 'SKILL.md'))
    if (!stat) continue
    const description = skillDescription(join(folder, 'SKILL.md'))
    assets.push({
      ref: { kind: 'skill', instance: instance.name, name },
      label: description ? `${name}: ${description}` : name,
      path: folder,
      size: folderSize(folder),
      modified: stat.mtimeMs,
    })
  }
  return assets
}

const DESCRIPTION_LENGTH = 100

/** The `description:` line of a skill's front matter, shortened. */
function skillDescription(path: string): string {
  try {
    const head = readFileSync(path, 'utf8').slice(0, 4000)
    if (!head.startsWith('---')) return ''
    const end = head.indexOf('\n---', 3)
    const front = end === -1 ? head : head.slice(0, end)
    const match = /^description:\s*(.+)$/m.exec(front)
    const text = (match?.[1] ?? '').trim().replace(/^["']|["']$/g, '')
    return text.length > DESCRIPTION_LENGTH ? `${text.slice(0, DESCRIPTION_LENGTH - 1)}…` : text
  } catch {
    return ''
  }
}

/** Transcripts still in the instance, plus the ones that only the archive has. */
export function listTranscripts(instance: Instance, home: string): Asset[] {
  const live = listSessionFiles(instance)
  const seen = new Set(live.map((file) => file.sessionId))
  const assets = live.map((file) => transcriptAsset(file, false))
  for (const file of listArchived(instance, home)) {
    if (!seen.has(file.sessionId)) assets.push(transcriptAsset(file, true))
  }
  return assets.sort((a, b) => b.modified - a.modified)
}

function transcriptAsset(file: SessionFile, archived: boolean): Asset {
  return {
    ref: { kind: 'transcript', instance: file.instance, name: file.sessionId },
    label: file.sessionId.slice(0, 8),
    path: file.path,
    size: file.size,
    modified: file.modified,
    ...(archived ? { archived: true } : {}),
  }
}

/** The archived transcripts of one instance, in the shape of the session index. */
export function listArchived(instance: Instance, home: string): SessionFile[] {
  const root = join(home, ARCHIVE, instance.name)
  const files: SessionFile[] = []
  for (const project of entries(root)) {
    for (const name of entries(join(root, project))) {
      const match = TRANSCRIPT.exec(name)
      const path = join(root, project, name)
      const stat = match ? fileStat(path) : null
      if (!match || !stat) continue
      files.push({
        instance: instance.name,
        sessionId: (match[1] as string).toLowerCase(),
        project,
        path,
        modified: stat.mtimeMs,
        size: stat.size,
      })
    }
  }
  return files
}

/** Compacted summaries that mclaude made of this instance's transcripts. */
export function listSummaries(instance: Instance, home: string): Asset[] {
  const root = join(home, SUMMARIES, instance.name)
  const assets: Asset[] = []
  for (const name of entries(root)) {
    if (!name.endsWith('.md')) continue
    const path = join(root, name)
    const stat = fileStat(path)
    if (!stat) continue
    const sessionId = name.slice(0, -'.md'.length)
    assets.push({
      ref: { kind: 'summary', instance: instance.name, name: sessionId },
      label: `summary of ${sessionId.slice(0, 8)}`,
      path,
      size: stat.size,
      modified: stat.mtimeMs,
    })
  }
  return assets
}

/** Every asset of one kind in an instance. */
export function listAssets(instance: Instance, kind: AssetKind, home: string): Asset[] {
  switch (kind) {
    case 'memory':
      return listMemory(instance)
    case 'skill':
      return listSkills(instance)
    case 'transcript':
      return listTranscripts(instance, home)
    case 'summary':
      return listSummaries(instance, home)
  }
}

/** Markdown files under `root/folder`, as paths relative to `root`. */
function markdownUnder(root: string, folder: string, depth: number): string[] {
  const found: string[] = []
  const walk = (current: string, left: number) => {
    for (const name of entries(current)) {
      const path = join(current, name)
      const stat = anyStat(path)
      if (!stat) continue
      if (stat.isDirectory() && left > 1) walk(path, left - 1)
      else if (stat.isFile() && name.endsWith('.md')) found.push(relative(root, path))
    }
  }
  walk(join(root, folder), depth)
  return found.sort()
}

const SIZE_DEPTH = 4

function folderSize(folder: string, depth = SIZE_DEPTH): number {
  let total = 0
  for (const name of entries(folder)) {
    const stat = anyStat(join(folder, name))
    if (!stat) continue
    if (stat.isFile()) total += stat.size
    else if (stat.isDirectory() && depth > 1) total += folderSize(join(folder, name), depth - 1)
  }
  return total
}

function entries(folder: string): string[] {
  try {
    return readdirSync(folder).sort()
  } catch {
    return []
  }
}

function anyStat(path: string) {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

function fileStat(path: string) {
  const stat = anyStat(path)
  return stat?.isFile() ? stat : null
}
