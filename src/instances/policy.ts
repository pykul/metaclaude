// What an instance allows.
//
// An organization's managed settings can refuse a plugin loaded for one
// session, refuse mods, or refuse hooks. mclaude asks Claude Code itself,
// without a login, a conversation or a model request:
//
// 1. `claude --plugin-dir <plugin> plugin list` exits 1 when session-only
//    plugins are refused.
// 2. `claude --plugin-dir <plugin> --init-only` loads the plugin and its mod,
//    runs the plugin's SessionStart hook, then exits. The hook leaves a mark
//    in a folder named by MCLAUDE_PROBE. The mod's hooks do not run, because
//    no session starts (observed on v2.1.337), so a mod is seen only when it
//    reports from a real session: `modSeenAt` in the config.
//
// The second run starts like any new session, so the instance's own
// SessionStart hooks run too. Claude Code keeps a data folder for the plugin
// in the instance and notes its use in the instance's `.claude.json`.
// https://code.claude.com/docs/en/plugins/mods/admin.md

import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROBE_VARIABLE } from '../internal/hook.ts'
import { cleanEnvironment } from '../launch/env.ts'
import { captureClaude } from '../launch/run.ts'
import type { Env } from '../paths.ts'
import { unpackPlugin } from '../plugin/unpack.ts'
import { BIN_VARIABLE, writeShim } from '../self.ts'
import { type Instance, modeOf, type Policy } from './config.ts'

const LIST_TIMEOUT_MS = 30_000
const INIT_TIMEOUT_MS = 60_000
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** What to assume for an instance that has not been checked: nothing is refused. */
export function assumedPolicy(claude: string): Policy {
  return { plugin: true, hooks: true, claude, checkedAt: '' }
}

/** True when the check should run again: never done, another Claude Code, or a week old. */
export function policyIsStale(policy: Policy | undefined, claude: string, now: Date): boolean {
  if (!policy?.checkedAt) return true
  if (policy.claude !== claude) return true
  return now.getTime() - Date.parse(policy.checkedAt) > MAX_AGE_MS
}

/** Runs the check. The instance's folder must exist: asking about a missing one would create it. */
export async function checkPolicy(
  instance: Instance,
  shell: Env,
  home: string,
  claude: string,
  claudeVersion: string,
  previous?: Policy,
): Promise<Policy> {
  const pluginDir = unpackPlugin(home)
  const marks = mkdtempSync(join(tmpdir(), 'mclaude-probe-'))
  const work = mkdtempSync(join(tmpdir(), 'mclaude-probe-cwd-'))
  const env = {
    ...cleanEnvironment(shell, instance).env,
    [PROBE_VARIABLE]: marks,
    [BIN_VARIABLE]: writeShim(home),
  }
  try {
    const listed = await captureClaude(
      { claude, args: [`--plugin-dir=${pluginDir}`, 'plugin', 'list'], env, cwd: work },
      LIST_TIMEOUT_MS,
    )
    // Exit code 1 is the refusal. Anything else, a timeout included, is no answer, and is not written down.
    if (listed.timedOut || (listed.code !== 0 && listed.code !== 1)) {
      throw new Error('the check gave no clear answer')
    }
    const plugin = listed.code === 0
    let hooks = false
    if (plugin) {
      await captureClaude(
        {
          claude,
          args: [`--session-id=${randomUUID()}`, `--plugin-dir=${pluginDir}`, '--init-only'],
          env,
          cwd: work,
        },
        INIT_TIMEOUT_MS,
      )
      hooks = existsSync(join(marks, 'hook'))
    }
    return {
      plugin,
      hooks,
      // What a running session reported before still holds, while the plugin is accepted.
      ...(plugin && previous?.modSeenAt ? { modSeenAt: previous.modSeenAt } : {}),
      claude: claudeVersion,
      checkedAt: new Date().toISOString(),
    }
  } finally {
    rmSync(marks, { recursive: true, force: true })
    rmSync(work, { recursive: true, force: true })
  }
}

/** One phrase for a list. */
export function describePolicy(policy: Policy | undefined): string {
  if (!policy?.checkedAt) return 'not checked yet'
  switch (modeOf(policy)) {
    case 'full':
      return policy.hooks ? 'everything allowed' : 'plugin and mod allowed, hooks refused'
    case 'no-mod':
      return policy.hooks
        ? 'plugin allowed. /mclaude and the row under the prompt have not been seen in a session yet'
        : 'plugin allowed, hooks refused. /mclaude and the row under the prompt have not been seen in a session yet'
    case 'launcher':
      return 'plugin refused: pins arrive through launch flags'
  }
}
