// What mclaude adds to a launch so the session gets its attachments.
//
// Everything is handed over as the session starts, with flags that load
// without a question: `--plugin-dir` for the mclaude plugin and for the
// plugin that holds the attached skills, `--settings` for a rule to read the
// launch's folder, and the launch's ID in the environment. No folder is added
// to the session with `--add-dir`: Claude Code asks whether to trust such a
// folder at every start. Nothing is written into the instance. Claude Code
// does not restore these flags on resume, so every launch passes them again.
// https://code.claude.com/docs/en/cli-reference.md

import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config, Instance, Policy } from '../instances/config.ts'
import { HOME_VARIABLE } from '../names.ts'
import { unpackPlugin } from '../plugin/unpack.ts'
import { BIN_VARIABLE, LAUNCH_VARIABLE, writeShim } from '../self.ts'
import { endOfOptions } from './args.ts'
import { type ListBackground, mayStillRun } from './background.ts'
import {
  type Attached,
  type LaunchRecord,
  launchOfSession,
  newLaunchId,
  newSessionId,
  processIsAlive,
  recordSession,
  removeStaleRuns,
  runFolder,
  saveLaunch,
} from './launches.ts'
import { indexText, memoryText, skillsText, stage } from './staging.ts'

export interface Delivery {
  /** Flags to put in front of the instance's default flags. Each is one word, in `--flag=value` form. */
  args: string[]
  /** Variables to add to the session's environment. */
  env: Record<string, string>
  /** Lines to show the person before `claude` starts. */
  notes: string[]
  launch: LaunchRecord
  /** Removes what the launch staged. Call it when `claude` has ended. */
  cleanup: () => void
}

/** Flags that pick which session runs. With one of them, mclaude does not choose the session ID. */
const PICKS_SESSION = [
  '--resume',
  '-r',
  '--continue',
  '-c',
  '--session-id',
  '--from-pr',
  '--teleport',
]

/**
 * Flags that start something mclaude does not stay in front of: a background
 * or cloud session, or the desktop app. Such a launch gets no delivery. A
 * session that is sent to the background later, from inside, keeps what it
 * was given: see `background.ts`.
 */
const NOT_DELIVERABLE = [
  '--bg',
  '--background',
  '--cloud',
  '--desktop',
  '--teleport',
  '--environment',
  '--help',
  '-h',
  '--version',
  '-v',
]

/** The most text mclaude passes as one argument. Linux takes 128 KiB in one. */
const ARGUMENT_BYTES = 100_000

/** True when the arguments hold one of the flags, alone or as `--flag=value`. */
export function hasFlag(args: readonly string[], flags: readonly string[]): boolean {
  return args
    .slice(0, endOfOptions(args))
    .some((arg) => flags.some((flag) => arg === flag || arg.startsWith(`${flag}=`)))
}

export function isDeliverable(args: readonly string[]): boolean {
  return !hasFlag(args, NOT_DELIVERABLE)
}

export interface DeliveryInput {
  config: Config
  home: string
  instance: Instance
  policy: Policy
  /** The arguments that go to `claude`, as planned so far. */
  args: readonly string[]
  /** The full ID of the session being resumed, when mclaude resolved it. */
  resumedSession?: string
  /** What was attached for this launch alone, with `--attach`. */
  attach: readonly Attached[]
  incognito: boolean
  /** The folder the session starts in. */
  cwd: string
  /** Asks Claude Code for an instance's background sessions, for the sweep of earlier launches. */
  background: ListBackground
}

export async function prepareDelivery(input: DeliveryInput): Promise<Delivery> {
  const { config, home, instance, policy } = input
  await removeStaleRuns(home, processIsAlive, (record) =>
    mayStillRun(config, record, input.background),
  )

  // A resumed session keeps what was attached to it the last time.
  const earlier = input.resumedSession ? launchOfSession(home, input.resumedSession) : undefined
  const launch: LaunchRecord = {
    id: newLaunchId(),
    instance: instance.name,
    incognito: input.incognito,
    pid: process.pid,
    createdAt: new Date().toISOString(),
    attached: [...(earlier?.attached ?? []), ...input.attach],
    sessions: [],
    jobs: [],
    cwd: input.cwd,
    standalone: false,
  }
  saveLaunch(home, launch)

  const args: string[] = []
  const notes: string[] = []
  // What tells the plugin's hook and mod which launch they run in, and where Metaclaude is.
  const ownVariables = {
    [LAUNCH_VARIABLE]: launch.id,
    [BIN_VARIABLE]: writeShim(home),
    [HOME_VARIABLE]: home,
  }
  if (input.resumedSession) {
    recordSession(home, launch.id, input.resumedSession)
  } else if (!hasFlag(input.args, PICKS_SESSION)) {
    const sessionId = newSessionId()
    recordSession(home, launch.id, sessionId)
    args.push(`--session-id=${sessionId}`)
  }

  const staging = await stage(config, home, launch)
  notes.push(...staging.notes)
  const withPlugin = policy.plugin
  const withHook = withPlugin && policy.hooks

  if (withPlugin) {
    // The second plugin holds the attached skills. It is passed even when
    // empty, so a skill attached during the session has a place to load from.
    args.push(`--plugin-dir=${unpackPlugin(home)}`, `--plugin-dir=${staging.skillsPlugin}`)
  }
  // An instance that refuses `--plugin-dir` refuses `--agents` with it, and
  // exits. So there the search goes to an agent Claude Code has built in.

  // The session may read the launch's folder: the search copies, and a memory
  // file too long to load. Nothing else is granted, and nothing may be
  // changed. No rule names a file in an instance's folder: a session reads
  // copies, from which keys and tokens were removed, and never the transcript
  // itself.
  if (hasFlag(input.args, ['--settings'])) {
    if (staging.transcripts.length + staging.memory.length > 0) {
      notes.push(
        'Your --settings is used as typed, so Claude Code may ask before it reads something attached.',
      )
    }
  } else {
    const allow = [`Read(/${staging.folder}/**)`]
    // The three names also travel as settings. `--settings` is one of the
    // flags Claude Code carries over to a session that is sent to the
    // background, so the plugin's hook finds its launch there by a documented
    // road. The variables of the process arrive there too (observed on
    // v2.1.337), which is what a launch with a `--settings` typed by hand
    // relies on.
    // https://code.claude.com/docs/en/agent-view.md#what-carries-over-when-you-background
    args.push(`--settings=${JSON.stringify({ permissions: { allow }, env: ownVariables })}`)
  }

  // The plugin's hooks hand the model the memory and the list of attached
  // conversations at every start of a session. Where they cannot run, both
  // travel in the system prompt, with the skills where the plugin cannot load.
  const prompt = [
    withHook ? '' : memoryText(staging.memory, Number.POSITIVE_INFINITY),
    withPlugin ? '' : skillsText(staging.skills),
    withHook || staging.transcripts.length === 0
      ? ''
      : indexText(staging.transcripts, instance, withPlugin ? 'agent' : 'explore'),
  ]
    .filter((text) => text.length > 0)
    .join('\n\n')
  if (prompt) {
    if (!hasFlag(input.args, ['--append-system-prompt-file'])) {
      const file = join(staging.folder, 'context.md')
      rmSync(file, { recursive: true, force: true })
      writeFileSync(file, `${prompt}\n`, { mode: 0o600, flag: 'wx' })
      args.push(`--append-system-prompt-file=${file}`)
    } else if (
      !hasFlag(input.args, ['--append-system-prompt']) &&
      Buffer.byteLength(prompt) <= ARGUMENT_BYTES
    ) {
      // Claude Code uses the flag and its file form together.
      args.push(`--append-system-prompt=${prompt}`)
    } else {
      notes.push(
        'Your --append-system-prompt-file is used as typed, so what is attached is left out of this session.',
      )
    }
  }

  return {
    args,
    env: ownVariables,
    notes,
    launch,
    cleanup: () => rmSync(runFolder(home, launch.id), { recursive: true, force: true }),
  }
}
