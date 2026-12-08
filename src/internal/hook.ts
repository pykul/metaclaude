// `mclaude hook <name>`: what the plugin's hooks run.
//
// Claude Code runs the SessionStart hooks at startup, on resume, after
// `/clear`, after a compaction and after a fork, and hands each the session
// ID. What a hook prints as `additionalContext` is added to the model's
// context, up to 10,000 characters for one hook. So there are two:
//
//   session-start    notes that the session belongs to this launch, and that
//                    it runs in the background when it does, stages what is
//                    attached, and answers with the list of attached
//                    conversations
//   session-memory   answers with the attached memory files and summaries
//
// A subagent starts with a context of its own and sees none of that. The
// SubagentStart hooks give it the same two things:
//
//   subagent-memory  the attached memory, for the agents that also get the
//                    person's own memory files
//   subagent-index   the list of attached conversations
//
// A session that Metaclaude did not start, because the plugin is installed
// in the instance and plain `claude` was run there, has no launcher to
// prepare it and none to tidy up after it. For that session alone, see
// `launch/standalone.ts`:
//
//   session-start    also makes the session's launch, and tells the model where
//                    attached skills are, since no flag could load them
//   session-end      removes what was staged, as the launcher would
//   allow-read       lets the session read what was staged for it without
//                    asking, which the launcher does with a setting
//
// Claude Code runs the hooks of one event at the same time. Only
// `session-start` writes anything: the others read and print.
// https://code.claude.com/docs/en/hooks.md

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { sameAsset } from '../assets/types.ts'
import { JOB_DIR_VARIABLE } from '../claude.ts'
import { type Config, findInstance, type Instance, loadConfig } from '../instances/config.ts'
import { listBackgroundWith, mayStillRun } from '../launch/background.ts'
import {
  type LaunchRecord,
  launchOfSession,
  loadLaunch,
  processIsAlive,
  recordSession,
  removeStaleRuns,
  runFolder,
  saveLaunch,
} from '../launch/launches.ts'
import {
  attachedMemory,
  CONTEXT_LIMIT,
  indexText,
  memoryText,
  skillsText,
  stage,
  stagedTranscripts,
} from '../launch/staging.ts'
import { isStandalone, standaloneLaunch } from '../launch/standalone.ts'
import { type Env, isInside, mclaudeHome } from '../paths.ts'
import { PLUGIN_NAME } from '../plugin/unpack.ts'
import { LAUNCH_VARIABLE } from '../self.ts'

/** Set by the policy probe. The hook then only leaves a mark that it ran. */
export const PROBE_VARIABLE = 'MCLAUDE_PROBE'

export const HOOKS = [
  'session-start',
  'session-memory',
  'subagent-memory',
  'subagent-index',
  // The two below matter only to a session that Metaclaude did not start.
  'session-end',
  'allow-read',
] as const
export type HookName = (typeof HOOKS)[number]

/**
 * mclaude's own search agent, as Claude Code names a plugin's agent. It gets
 * nothing: it works from the one file it is handed, and a list of
 * conversations would only send it searching for more.
 */
const SEARCH_AGENTS = [`${PLUGIN_NAME}:conversation-search`, 'conversation-search']

/**
 * The built-in agents Claude Code starts without the person's own memory
 * files, to keep them quick. Attached memory follows the same rule.
 * https://code.claude.com/docs/en/sub-agents.md
 */
const WITHOUT_MEMORY = ['Explore', 'Plan']

interface HookInput {
  session_id?: unknown
  source?: unknown
  agent_type?: unknown
  cwd?: unknown
  tool_input?: unknown
}

interface Details {
  sessionId: string
  agent: string
  source: string
  cwd: string
  /** The file or folder a tool call is about, for `allow-read`. */
  target: string
}

function parse(input: string): Details {
  try {
    const details = JSON.parse(input) as HookInput
    const tool = (details.tool_input ?? {}) as { file_path?: unknown; path?: unknown }
    const target = typeof tool.file_path === 'string' ? tool.file_path : tool.path
    return {
      sessionId: typeof details.session_id === 'string' ? details.session_id : '',
      agent: typeof details.agent_type === 'string' ? details.agent_type : '',
      source: typeof details.source === 'string' ? details.source : '',
      cwd: typeof details.cwd === 'string' ? details.cwd : '',
      target: typeof target === 'string' ? target : '',
    }
  } catch {
    // No details. The context is still worth giving.
    return { sessionId: '', agent: '', source: '', cwd: '', target: '' }
  }
}

/**
 * How a session starts with nothing in its context: new, or after `/clear`.
 * A resume, a compaction and a fork bring earlier context along, and with it
 * a list of attached conversations that the new one has to replace.
 * https://code.claude.com/docs/en/hooks.md
 */
const STARTS_EMPTY = ['startup', 'clear']

/**
 * The launch with what its session had attached under an earlier launch. A
 * session picked in Claude Code's own list arrives here from another launch,
 * and what was attached to it then comes along.
 *
 * The hooks of one event run at the same time, and `session-start` moves the
 * session over to this launch while the others read. It saves the launch with
 * the earlier attachments first and moves the session second. So a reader
 * that finds the session already on this launch takes the launch as it is
 * saved now, not as it read it a moment before.
 */
export function withEarlier(home: string, record: LaunchRecord, sessionId: string): LaunchRecord {
  const earlier = sessionId ? launchOfSession(home, sessionId) : undefined
  if (!earlier) return record
  if (earlier.id === record.id) return earlier
  const missing = earlier.attached.filter(
    (item) => !record.attached.some((mine) => sameAsset(mine.asset, item.asset)),
  )
  return missing.length > 0 ? { ...record, attached: [...record.attached, ...missing] } : record
}

function context(event: 'SessionStart' | 'SubagentStart', text: string, reloadSkills = false) {
  // Nothing to say and nothing to ask for: no answer at all.
  if (!text && !reloadSkills) return ''
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: event,
      ...(text ? { additionalContext: text } : {}),
      ...(reloadSkills ? { reloadSkills: true } : {}),
    },
  })
}

interface Launch {
  home: string
  config: Config
  instance: Instance
  record: LaunchRecord
}

/**
 * The launch a hook runs in, read without writing. For a session that
 * Metaclaude did not start it is the session's own launch, as it is or as
 * `session-start` is about to make it. Undefined when there is none.
 */
function launchOf(shell: Env, sessionId: string, cwd: string): Launch | undefined {
  const launch = shell[LAUNCH_VARIABLE]
  if (shell[PROBE_VARIABLE]) return undefined
  if (!launch) return standaloneLaunch(shell, sessionId, cwd, false)
  const home = mclaudeHome(shell)
  const record = loadLaunch(home, launch)
  if (!record) return undefined
  const config = loadConfig(home, shell)
  const instance = findInstance(config, record.instance)
  if (!instance) return undefined
  return { home, config, instance, record: withEarlier(home, record, sessionId) }
}

/** Runs one hook. `input` is what Claude Code wrote to the hook's standard input. */
export async function runHook(name: HookName, input: string, shell: Env): Promise<string> {
  const { sessionId, agent, source, cwd, target } = parse(input)
  if (name === 'session-start') return sessionStartHook(sessionId, shell, source, cwd)
  if (name === 'session-end') return sessionEndHook(sessionId, shell)
  if (name === 'allow-read') return allowReadHook(sessionId, shell, target)

  const launch = launchOf(shell, sessionId, cwd)
  if (!launch) return ''
  const { home, config, instance, record } = launch
  const memory = () => memoryText(attachedMemory(config, home, record), CONTEXT_LIMIT)
  switch (name) {
    case 'session-memory':
      return context('SessionStart', memory())
    case 'subagent-memory':
      if (SEARCH_AGENTS.includes(agent) || WITHOUT_MEMORY.includes(agent)) return ''
      return context('SubagentStart', memory())
    case 'subagent-index': {
      if (SEARCH_AGENTS.includes(agent)) return ''
      const lines = stagedTranscripts(config, home, record)
      // A subagent starts with no earlier list to replace, so nothing is said when nothing is attached.
      return lines.length > 0
        ? context('SubagentStart', indexText(lines, instance, 'subagent'))
        : ''
    }
  }
}

/**
 * A session that Metaclaude did not start, at its start: its launch is made,
 * what is pinned or attached to it is staged, and the model is told. No flag
 * could give the session a plugin for attached skills, so it is told where
 * each one is, as in an instance that refuses plugins.
 */
async function standaloneStart(
  sessionId: string,
  shell: Env,
  source: string,
  cwd: string,
): Promise<string> {
  const own = standaloneLaunch(shell, sessionId, cwd, true)
  if (!own) return ''
  // What earlier sessions without a launcher left, when they ended without saying so.
  const background = listBackgroundWith(shell, cwd || own.home)
  await removeStaleRuns(own.home, processIsAlive, (record) =>
    record.id === own.record.id
      ? Promise.resolve(true)
      : mayStillRun(own.config, record, background),
  ).catch(() => {})
  const staging = await stage(own.config, own.home, own.record)
  const nothingToReplace = staging.transcripts.length === 0 && STARTS_EMPTY.includes(source)
  const texts = [
    nothingToReplace ? '' : indexText(staging.transcripts, own.instance),
    skillsText(staging.skills),
  ].filter((text) => text.length > 0)
  return context('SessionStart', texts.join('\n\n'))
}

/**
 * The end of a session that Metaclaude did not start: what was staged for it
 * goes, as it does when a launcher sees its session end. A background session
 * is left alone. Its process ends when the supervisor puts it to sleep, and
 * the session itself lives on, so the sweep asks Claude Code about that one.
 */
function sessionEndHook(sessionId: string, shell: Env): string {
  if (shell[PROBE_VARIABLE] || !isStandalone(shell) || shell[JOB_DIR_VARIABLE]) return ''
  const own = standaloneLaunch(shell, sessionId, '', false)
  if (own && own.record.jobs.length === 0) {
    rmSync(runFolder(own.home, own.record.id), { recursive: true, force: true })
  }
  return ''
}

/**
 * Lets a session that Metaclaude did not start read what was staged for it,
 * without a question: the search copies of attached conversations, and a
 * memory file too long to load. A launcher gives that with a setting when it
 * starts the session. Only a path inside the session's own launch folder is
 * allowed. For any other the hook says nothing, and Claude Code decides as it
 * would without it.
 * https://code.claude.com/docs/en/hooks.md
 */
function allowReadHook(sessionId: string, shell: Env, target: string): string {
  if (shell[PROBE_VARIABLE] || !isStandalone(shell) || !target) return ''
  const own = standaloneLaunch(shell, sessionId, '', false)
  if (!own || !isInside(target, runFolder(own.home, own.record.id))) return ''
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: 'A copy that Metaclaude staged for this session.',
    },
  })
}

async function sessionStartHook(
  sessionId: string,
  shell: Env,
  source: string,
  cwd: string,
): Promise<string> {
  const probe = shell[PROBE_VARIABLE]
  if (probe) {
    mkdirSync(probe, { recursive: true })
    writeFileSync(join(probe, 'hook'), 'ran')
    return ''
  }

  const launch = shell[LAUNCH_VARIABLE]
  if (!launch) return standaloneStart(sessionId, shell, source, cwd)
  const home = mclaudeHome(shell)
  let record = loadLaunch(home, launch)
  if (!record) return ''

  if (sessionId) {
    const merged = withEarlier(home, record, sessionId)
    // Saved before the session is moved to this launch: see `withEarlier`.
    if (merged.attached.length > record.attached.length) saveLaunch(home, merged)
    // In a background session Claude Code names the session's own folder. Its
    // name is the ID the session is listed by, which is how the launcher later
    // learns that this launch has a session that outlives its terminal.
    const jobFolder = shell[JOB_DIR_VARIABLE]
    recordSession(home, record.id, sessionId, jobFolder ? basename(jobFolder) : '')
    record = loadLaunch(home, launch) ?? merged
  }

  const config = loadConfig(home, shell)
  const instance = findInstance(config, record.instance)
  if (!instance) return ''
  const staging = await stage(config, home, record)
  // Claude Code looks for skills while this hook still runs, and staging
  // writes each attached skill again. `reloadSkills` makes it look once more
  // when the hooks are done, so it never keeps a skill it saw half written.
  // With nothing attached, the list is one line that says so. It is there to
  // replace an earlier list. A session that starts empty has none, and a
  // model that is told "no conversations are attached" counts that as
  // something it was given (observed on v2.1.337).
  const nothingToReplace = staging.transcripts.length === 0 && STARTS_EMPTY.includes(source)
  return context(
    'SessionStart',
    nothingToReplace ? '' : indexText(staging.transcripts, instance),
    staging.skills.length > 0,
  )
}
