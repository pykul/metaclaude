// Starting `claude` and waiting for it.
//
// mclaude stays in front of `claude` for the whole session, in the same
// process group and on the same terminal. Observed on v2.1.337: Ctrl+Z stops
// both and `fg` brings both back, and Claude Code reads Ctrl+C as a key, so
// the launcher needs no terminal handling of its own.

import { accessSync, constants as fsConstants, statSync } from 'node:fs'
import { constants } from 'node:os'
import { delimiter, resolve } from 'node:path'
import { isClaudeVariable } from '../claude.ts'
import { UserError } from '../errors.ts'
import { CLAUDE_COMMAND, PRODUCT } from '../names.ts'
import type { Env } from '../paths.ts'

const SIGNAL_NUMBERS: Record<string, number> = constants.signals

/**
 * Finds `claude` on the shell's `PATH`, as a full path. A `PATH` entry such as
 * `.` is read from `cwd`, the folder the command was typed in. A relative
 * result would name another file once a resume moves to the session's folder.
 */
export function findClaude(shell: Env, cwd: string): string {
  for (const entry of (shell.PATH ?? '').split(delimiter)) {
    // An empty entry means the current folder, as in a shell.
    const candidate = resolve(cwd, entry, CLAUDE_COMMAND)
    if (isExecutableFile(candidate)) return candidate
  }
  throw new UserError(
    `${CLAUDE_COMMAND} is not on your PATH. Install Claude Code first: https://code.claude.com/docs/en/setup\n` +
      `If your shell reaches it through an alias, add its folder to PATH: ${PRODUCT} does not see aliases.`,
    127,
  )
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, fsConstants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export interface RunOptions {
  claude: string
  args: readonly string[]
  /** The complete environment. Nothing is inherited from mclaude's own. */
  env: Record<string, string>
  cwd: string
}

/** Runs `claude` on this terminal and returns its exit code. */
export async function runClaude(options: RunOptions): Promise<number> {
  const child = Bun.spawn([options.claude, ...options.args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ['inherit', 'inherit', 'inherit'],
  })

  // The terminal sends Ctrl+C and Ctrl+\ to the whole group, so `claude` has
  // them already. mclaude only has to outlive them, to report the exit code.
  const ignore = () => {}
  process.on('SIGINT', ignore)
  process.on('SIGQUIT', ignore)
  // These two reach mclaude alone when another process sends them. Hand them on.
  const forward = (signal: NodeJS.Signals) => {
    try {
      child.kill(signal)
    } catch {
      // The child is gone already.
    }
  }
  process.on('SIGTERM', forward)
  process.on('SIGHUP', forward)

  try {
    const code = await child.exited
    if (child.signalCode) return 128 + (SIGNAL_NUMBERS[child.signalCode] ?? 0)
    return code
  } finally {
    process.off('SIGINT', ignore)
    process.off('SIGQUIT', ignore)
    process.off('SIGTERM', forward)
    process.off('SIGHUP', forward)
  }
}

export interface Captured {
  /** The exit code, or -1 when the command was stopped before it ended. */
  code: number
  stdout: string
  timedOut: boolean
}

/** The most output a helper call may produce. `auth status` prints well under 1 KB. */
const MAX_CAPTURE_BYTES = 256 * 1024

/** How long to wait for the rest of the output once the command has ended. */
const DRAIN_MS = 200

/**
 * Runs a command for its output, such as `claude auth status`. It never
 * prints, and it never takes longer than `timeoutMs` plus a moment: a command
 * that hangs is killed, and output that something keeps open after the
 * command ended is not waited for.
 */
export async function captureClaude(options: RunOptions, timeoutMs: number): Promise<Captured> {
  const child = Bun.spawn([options.claude, ...options.args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'ignore'],
  })

  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let stdout = ''
  let bytes = 0
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      bytes += value.byteLength
      if (bytes > MAX_CAPTURE_BYTES) {
        child.kill('SIGKILL')
        return
      }
      stdout += decoder.decode(value, { stream: true })
    }
  })().catch(() => {})

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((done) => {
    timer = setTimeout(() => done('timeout'), timeoutMs)
  })
  const outcome = await Promise.race([child.exited.then(() => 'exited' as const), timeout])
  clearTimeout(timer)
  if (outcome === 'timeout') child.kill('SIGKILL')

  // The output has normally ended by now. Something else may hold it open, so do not wait long.
  await Promise.race([reading, Bun.sleep(DRAIN_MS)])
  await reader.cancel().catch(() => {})
  return { code: child.exitCode ?? -1, stdout, timedOut: outcome === 'timeout' }
}

const VERSION_TIMEOUT_MS = 10_000

/**
 * The installed Claude Code version, or null. `claude --version` reads no
 * config folder (observed on v2.1.337: it does not create one), so it runs
 * with every Claude Code variable removed and with no instance at all.
 */
export async function claudeVersion(shell: Env, cwd: string): Promise<string | null> {
  try {
    const env: Record<string, string> = {}
    for (const [name, value] of Object.entries(shell)) {
      if (value !== undefined && !isClaudeVariable(name)) env[name] = value
    }
    const result = await captureClaude(
      { claude: findClaude(shell, cwd), args: ['--version'], env, cwd },
      VERSION_TIMEOUT_MS,
    )
    return /\d+\.\d+\.\d+/.exec(result.stdout)?.[0] ?? null
  } catch {
    return null
  }
}
