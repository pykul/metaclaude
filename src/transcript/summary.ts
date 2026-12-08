// What mclaude shows and needs to know about one session, read from its transcript.
//
// The fields follow the Agent SDK's `SDKSessionInfo` where the two overlap
// (label, first prompt, working directory, branch, creation time), so the SDK
// could stand behind this module without a change to its callers.

import { basename, dirname } from 'node:path'
import { parseEntry } from './entry.ts'
import { readLines } from './lines.ts'

export interface SessionSummary {
  /** From the file name, which is what `claude --resume` matches. */
  sessionId: string
  /** The name the user set, with `-n` or `/rename`. */
  customTitle?: string
  /** The title Claude Code generated. */
  generatedTitle?: string
  /** The first thing the user sent, on one line. */
  firstPrompt?: string
  /** What to show: the user's name, else the generated title, else the first prompt. */
  label: string
  /** The folder the session belongs to. See `pickWorkingDirectory`. */
  cwd?: string
  /** Every working directory the transcript records, in order of first use. */
  cwds: string[]
  /** The branch at the end of the session. */
  gitBranch?: string
  /** The newest Claude Code version that wrote to the transcript. */
  claudeVersion?: string
  /** Earliest and latest entry times, as ISO strings. */
  createdAt?: string
  lastActiveAt?: string
  /**
   * The session this conversation went on in, when it was sent to the
   * background and nothing was said here since. This transcript is then an
   * earlier copy of that one. A person can come back to it and go on: then it
   * is a conversation of its own again, and this is not set.
   */
  continuedIn?: string
  /** Messages the user sent. Commands, tool results and summaries do not count. */
  prompts: number
  compactions: number
  /** Lines that were read as entries, and lines that were not. */
  entries: number
  unreadable: number
}

const FIRST_PROMPT_LENGTH = 200
const TITLE_LENGTH = 200

/** Reads a transcript from start to end and summarizes it. Unknown entries are skipped. */
export async function summarizeTranscript(path: string): Promise<SessionSummary> {
  const folder = basename(dirname(path))
  const summary: SessionSummary = {
    sessionId: basename(path).replace(/\.jsonl$/, ''),
    label: '',
    cwds: [],
    prompts: 0,
    compactions: 0,
    entries: 0,
    unreadable: 0,
  }

  for await (const line of readLines(path)) {
    const entry = parseEntry(line)
    if (entry === null) {
      if (line.trim().length > 0) summary.unreadable++
      continue
    }
    summary.entries++

    if (entry.timestamp !== undefined) {
      if (summary.createdAt === undefined || entry.timestamp < summary.createdAt) {
        summary.createdAt = entry.timestamp
      }
      if (summary.lastActiveAt === undefined || entry.timestamp > summary.lastActiveAt) {
        summary.lastActiveAt = entry.timestamp
      }
    }
    if (entry.cwd !== undefined && !summary.cwds.includes(entry.cwd)) summary.cwds.push(entry.cwd)
    if (entry.gitBranch !== undefined) summary.gitBranch = entry.gitBranch
    if (entry.version !== undefined) summary.claudeVersion = entry.version

    switch (entry.kind) {
      case 'title':
        // Claude Code appends titles again as the session goes on. The newest wins.
        if (entry.source === 'user') summary.customTitle = oneLine(entry.title, TITLE_LENGTH)
        else summary.generatedTitle = oneLine(entry.title, TITLE_LENGTH)
        break
      case 'compact-boundary':
        summary.compactions++
        break
      case 'continued-in':
        summary.continuedIn = entry.continuedIn
        break
      case 'user':
        if (entry.role === 'prompt' && !entry.sidechain) {
          summary.prompts++
          // Said after the conversation moved on: the person came back and went on here.
          delete summary.continuedIn
          // A prompt can be an image with no text. The first one with text gives the label.
          const text = oneLine(entry.text, FIRST_PROMPT_LENGTH)
          if (summary.firstPrompt === undefined && text.length > 0) summary.firstPrompt = text
        }
        break
      default:
        break
    }
  }

  const cwd = pickWorkingDirectory(summary.cwds, folder)
  if (cwd !== undefined) summary.cwd = cwd
  summary.label = summary.customTitle || summary.generatedTitle || summary.firstPrompt || ''
  return summary
}

/**
 * The name Claude Code gives a project folder: the working directory with
 * every character that is not a letter or digit replaced by `-`. Past 200
 * characters Claude Code cuts the name and appends a hash.
 */
export function projectFolderName(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-')
}

const PROJECT_NAME_LIMIT = 200

export function isProjectFolderOf(cwd: string, folder: string): boolean {
  const name = projectFolderName(cwd)
  return name.length <= PROJECT_NAME_LIMIT
    ? name === folder
    : folder.startsWith(name.slice(0, PROJECT_NAME_LIMIT))
}

/**
 * The folder a session belongs to. A transcript can record several working
 * directories. The one whose project folder name matches where the transcript
 * is stored is the session's own. Without a match, the first one recorded.
 */
export function pickWorkingDirectory(cwds: readonly string[], folder: string): string | undefined {
  return cwds.find((cwd) => isProjectFolderOf(cwd, folder)) ?? cwds[0]
}

function oneLine(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}
