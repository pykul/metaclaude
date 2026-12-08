// The clean environment: what `claude` receives when mclaude starts an instance.
//
// A credential or provider variable in the shell must never override an
// instance's own login. So every Claude Code variable is removed, and only
// the instance's own are put back. Everything else passes through, because
// the commands Claude runs need `PATH`, proxy settings and tool tokens.

import { choosesCredential, isClaudeVariable } from '../claude.ts'
import type { Instance } from '../instances/config.ts'
import { CONFIG_DIR_VARIABLE } from '../names.ts'
import { type Env, isDefaultConfigDir } from '../paths.ts'

export interface CleanEnvironment {
  /** The exact environment for `claude`. */
  env: Record<string, string>
  /** Names of the shell variables that were removed. */
  removed: string[]
  /** Names from the instance's `passEnv` that the shell sets, and that were handed on. */
  passed: string[]
  /** Names from the instance's `passEnv` that the shell does not set. */
  missing: string[]
}

export function cleanEnvironment(shell: Env, instance: Instance): CleanEnvironment {
  const env: Record<string, string> = {}
  const removed: string[] = []
  for (const [name, value] of Object.entries(shell)) {
    if (value === undefined) continue
    if (isClaudeVariable(name)) removed.push(name)
    else env[name] = value
  }

  const passed: string[] = []
  const missing: string[] = []
  for (const name of instance.passEnv) {
    const value = shell[name]
    if (value === undefined || value === '') {
      missing.push(name)
    } else {
      env[name] = value
      passed.push(name)
    }
  }

  Object.assign(env, instance.env)
  // Last, so nothing above can point the instance at another folder. The
  // default folder is reached by leaving the variable out: named, Claude Code
  // would keep a second state file for it and no longer match plain `claude`
  // (observed on v2.1.337).
  delete env[CONFIG_DIR_VARIABLE]
  if (!isDefaultConfigDir(instance.configDir, shell)) env[CONFIG_DIR_VARIABLE] = instance.configDir

  return {
    env,
    removed: removed.filter((name) => !passed.includes(name)).sort(),
    passed,
    missing,
  }
}

/** Splits removed names into the ones that pick a credential or provider, and the rest. */
export function credentialVariables(names: string[]): { credential: string[]; other: string[] } {
  const credential = names.filter(choosesCredential)
  const other = names.filter((name) => !choosesCredential(name))
  return { credential, other }
}
