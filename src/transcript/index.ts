// The one transcript parser. Everything outside this folder imports from here.

export type {
  AssistantEntry,
  CompactBoundaryEntry,
  Entry,
  EntryMeta,
  OtherEntry,
  TitleEntry,
  ToolCall,
  UserEntry,
  UserRole,
} from './entry.ts'
export { parseEntry } from './entry.ts'
export { MAX_LINE_LENGTH, readLines } from './lines.ts'
export type { SearchCopyHeader } from './render.ts'
export { writeSearchCopy } from './render.ts'
export type { SessionSummary } from './summary.ts'
export {
  isProjectFolderOf,
  pickWorkingDirectory,
  projectFolderName,
  summarizeTranscript,
} from './summary.ts'
