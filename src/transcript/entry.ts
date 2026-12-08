// One line of a transcript, turned into something the rest of mclaude can use.
//
// The entry format is internal to Claude Code and changes between versions.
// This file is the only place that knows it. It reads the few fields mclaude
// needs and treats everything else, known or unknown, as `other`. A line that
// is not an entry gives null. Nothing here throws on bad input.
//
// Written against v2.1.337. `test/fixtures/` holds scrubbed examples.

/** Fields that most entries carry. All are optional, because some entries have none. */
export interface EntryMeta {
  /** ISO time. Entries are not always in time order. */
  timestamp?: string
  /** Working directory when the entry was written. */
  cwd?: string
  gitBranch?: string
  /** The Claude Code version that wrote the entry. */
  version?: string
  sessionId?: string
  uuid?: string
  /** True for a subagent's message kept inside the main transcript. */
  sidechain: boolean
}

/**
 * What a `user` entry really is. Claude Code stores several things as user
 * messages, and only `prompt` is something the user typed or sent.
 */
export type UserRole = 'prompt' | 'summary' | 'meta' | 'command' | 'tool-result'

export interface UserEntry extends EntryMeta {
  kind: 'user'
  role: UserRole
  text: string
  /** What tools returned, when the entry carries tool results. */
  toolResults: string[]
}

/** A tool Claude called: its name and, in a few words, what it was called with. */
export interface ToolCall {
  name: string
  input: string
}

export interface AssistantEntry extends EntryMeta {
  kind: 'assistant'
  /** The visible text. Thinking and tool calls are left out. */
  text: string
  toolCalls: ToolCall[]
  model?: string
}

export interface TitleEntry extends EntryMeta {
  kind: 'title'
  /** `user` for a name set with `-n` or `/rename`, `generated` for Claude Code's own title. */
  source: 'user' | 'generated'
  title: string
}

export interface CompactBoundaryEntry extends EntryMeta {
  kind: 'compact-boundary'
  /** `manual` or `auto`, when recorded. */
  trigger?: string
}

/**
 * The mark Claude Code leaves at the end of a conversation that goes on under
 * another session ID: it was sent to the background, with `/background` or a
 * left arrow on an empty prompt. The new session's transcript starts with a
 * copy of everything said so far, so this one is an earlier copy from then
 * on, unless the person resumes it and goes on in it: then entries follow
 * the mark, and there are two conversations with one beginning.
 * Observed on v2.1.337: `{"type":"continued-in","continuedInSessionId":"…"}`.
 * `/fork` leaves no such mark: there both conversations go on.
 */
export interface ContinuedInEntry extends EntryMeta {
  kind: 'continued-in'
  /** The session the conversation goes on in. */
  continuedIn: string
}

/** Any entry mclaude does not use, whether Claude Code v2.1.337 writes it or a later one adds it. */
export interface OtherEntry extends EntryMeta {
  kind: 'other'
  type: string
  subtype?: string
}

export type Entry =
  | UserEntry
  | AssistantEntry
  | TitleEntry
  | CompactBoundaryEntry
  | ContinuedInEntry
  | OtherEntry

/** Parses one line. Returns null for a blank line, broken JSON or a value that is not an entry. */
export function parseEntry(line: string): Entry | null {
  if (line.length === 0 || line.trim().length === 0) return null
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(raw) || typeof raw.type !== 'string') return null
  const meta = readMeta(raw)

  switch (raw.type) {
    case 'user': {
      const content = isRecord(raw.message) ? raw.message.content : undefined
      const text = textOf(content)
      return {
        kind: 'user',
        role: userRole(raw, content, text),
        text,
        toolResults: toolResultsOf(content),
        ...meta,
      }
    }
    case 'assistant': {
      const message = isRecord(raw.message) ? raw.message : {}
      const entry: AssistantEntry = {
        kind: 'assistant',
        text: textOf(message.content),
        toolCalls: toolCallsOf(message.content),
        ...meta,
      }
      if (typeof message.model === 'string') entry.model = message.model
      return entry
    }
    case 'continued-in':
      return typeof raw.continuedInSessionId === 'string'
        ? { kind: 'continued-in', continuedIn: raw.continuedInSessionId, ...meta }
        : other(raw, meta)
    case 'custom-title':
      return typeof raw.customTitle === 'string'
        ? { kind: 'title', source: 'user', title: raw.customTitle, ...meta }
        : other(raw, meta)
    case 'ai-title':
      return typeof raw.aiTitle === 'string'
        ? { kind: 'title', source: 'generated', title: raw.aiTitle, ...meta }
        : other(raw, meta)
    case 'system':
      if (raw.subtype === 'compact_boundary') {
        const entry: CompactBoundaryEntry = { kind: 'compact-boundary', ...meta }
        const details = raw.compactMetadata
        if (isRecord(details) && typeof details.trigger === 'string') {
          entry.trigger = details.trigger
        }
        return entry
      }
      return other(raw, meta)
    default:
      return other(raw, meta)
  }
}

function other(raw: Record<string, unknown>, meta: EntryMeta): OtherEntry {
  const entry: OtherEntry = { kind: 'other', type: raw.type as string, ...meta }
  if (typeof raw.subtype === 'string') entry.subtype = raw.subtype
  return entry
}

function readMeta(raw: Record<string, unknown>): EntryMeta {
  const meta: EntryMeta = { sidechain: raw.isSidechain === true }
  if (typeof raw.timestamp === 'string') meta.timestamp = raw.timestamp
  if (typeof raw.cwd === 'string') meta.cwd = raw.cwd
  if (typeof raw.gitBranch === 'string') meta.gitBranch = raw.gitBranch
  if (typeof raw.version === 'string') meta.version = raw.version
  if (typeof raw.sessionId === 'string') meta.sessionId = raw.sessionId
  if (typeof raw.uuid === 'string') meta.uuid = raw.uuid
  return meta
}

/** Output of a slash command, a shell escape or a notice, stored as a user message. */
const WRAPPER =
  /^\s*<(command-name|command-message|command-args|local-command-[a-z]+|system-reminder|bash-input|bash-stdout|bash-stderr|task-notification|user-prompt-submit-hook)>/

function userRole(raw: Record<string, unknown>, content: unknown, text: string): UserRole {
  if (raw.isCompactSummary === true) return 'summary'
  if (raw.isMeta === true) return 'meta'
  if (Array.isArray(content) && content.some(isToolResult)) return 'tool-result'
  if (WRAPPER.test(text)) return 'command'
  return 'prompt'
}

function isToolResult(block: unknown): boolean {
  return isRecord(block) && block.type === 'tool_result'
}

/** The text of a message: the string itself, or its text blocks joined. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The text of each tool result in a message. A result can be a string or a list of text blocks. */
function toolResultsOf(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  const results: string[] = []
  for (const block of content) {
    if (isRecord(block) && block.type === 'tool_result') results.push(textOf(block.content))
  }
  return results
}

/** The input fields that say most about a tool call, in the order to look for them. */
const TELLING_INPUTS = [
  'file_path',
  'path',
  'command',
  'pattern',
  'query',
  'url',
  'skill',
  'description',
  'prompt',
]

const TOOL_INPUT_LENGTH = 200

function toolCallsOf(content: unknown): ToolCall[] {
  if (!Array.isArray(content)) return []
  const calls: ToolCall[] = []
  for (const block of content) {
    if (!isRecord(block) || block.type !== 'tool_use' || typeof block.name !== 'string') continue
    calls.push({ name: block.name, input: briefInput(block.input) })
  }
  return calls
}

function briefInput(input: unknown): string {
  if (!isRecord(input)) return ''
  for (const field of TELLING_INPUTS) {
    const value = input[field]
    if (typeof value === 'string' && value.length > 0) return shorten(value)
  }
  try {
    return shorten(JSON.stringify(input))
  } catch {
    return ''
  }
}

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > TOOL_INPUT_LENGTH ? `${flat.slice(0, TOOL_INPUT_LENGTH - 1)}…` : flat
}
