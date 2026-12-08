// A throwaway world for one test: a home folder, an mclaude folder, copies of
// the fixture instances, and the stub `claude` first on PATH. Nothing here
// touches a real Claude Code config folder.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  addInstance,
  type Config,
  emptyConfig,
  type InstanceDraft,
  saveConfig,
} from '../../src/instances/config.ts'

const REPO = resolve(import.meta.dir, '../..')
export const FIXTURES = join(REPO, 'test/fixtures')
export const STUB_DIR = join(REPO, 'test/stub')
export const CLI = join(REPO, 'src/cli.ts')

/** IDs in the fixtures. */
export const SESSION_A = 'eb4266cd-2a01-4d01-b3e3-3f9b546bf079'
export const SESSION_A_CLEARED = '0c49fe73-f3e3-468e-ad9c-8550deb7442b'
export const SESSION_B = '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b'
export const SESSION_B_PRINT = '7c5dcf5d-1111-4222-8333-444455556666'
export const PROJECT_A = '-home-user-work-proj-a'
export const PROJECT_B = '-home-user-work-proj-b'

export interface Sandbox {
  root: string
  home: string
  mclaudeHome: string
  /** Config folders: copies of the fixture instances. */
  instanceA: string
  instanceB: string
  /** Where the stub writes what it received. */
  record: string
  /** A shell environment for mclaude, with typical Claude Code variables set. */
  env: Record<string, string>
  /** Writes a config with the given instances and returns it. */
  configure: (...drafts: InstanceDraft[]) => Config
  /** What the stub `claude` was started with, or null when it never ran. */
  recorded: () => Recorded | null
  cleanup: () => void
}

export interface Recorded {
  args: string[]
  env: Record<string, string>
  cwd: string
  stdinIsTerminal: boolean
  /** What the plugin's `session-start` hook answered, when the stub was asked to run the hooks. */
  hookOutput?: string
  /** What the plugin's `session-memory` hook answered then. */
  memoryOutput?: string
  /** What the `subagent-memory` and `subagent-index` hooks answered, when the stub played a subagent. */
  subagentOutput?: [string, string]
  /** What arrived on standard input, when the stub was asked to answer a print-mode request. */
  stdin?: string
}

/** The flags mclaude adds to a session by itself. Each is one word, in `--flag=value` form. */
const DELIVERY_FLAGS = [
  '--session-id=',
  '--plugin-dir=',
  '--settings=',
  '--append-system-prompt-file=',
  '--append-system-prompt=',
]

/** The arguments of a recorded launch without the ones mclaude added for delivery. */
export function typedArgs(recorded: Recorded | null): string[] | undefined {
  return recorded?.args.filter((arg) => !DELIVERY_FLAGS.some((flag) => arg.startsWith(flag)))
}

/** The first value of one flag mclaude added, such as `--plugin-dir`. */
export function deliveryFlag(recorded: Recorded | null, flag: string): string | undefined {
  return recorded?.args.find((arg) => arg.startsWith(`${flag}=`))?.slice(flag.length + 1)
}

export function createSandbox(): Sandbox {
  const root = mkdtempSync(join(tmpdir(), 'mclaude-test-'))
  const home = join(root, 'home')
  const mclaudeHome = join(root, 'mclaude')
  const instanceA = join(root, 'instance-a')
  const instanceB = join(root, 'instance-b')
  mkdirSync(home, { recursive: true })
  cpSync(join(FIXTURES, 'instance-a'), instanceA, { recursive: true })
  cpSync(join(FIXTURES, 'instance-b'), instanceB, { recursive: true })
  const record = join(root, 'record.json')

  const env: Record<string, string> = {
    HOME: home,
    MCLAUDE_HOME: mclaudeHome,
    PATH: `${STUB_DIR}:${dirname(process.execPath)}:/usr/bin:/bin`,
    TZ: 'UTC',
    STUB_RECORD: record,
    // What a real shell may hold. mclaude must keep all of it away from `claude`.
    ANTHROPIC_API_KEY: 'test-value-not-a-key',
    ANTHROPIC_BASE_URL: 'https://example.invalid',
    CLAUDE_CODE_USE_BEDROCK: '1',
    CLAUDE_CONFIG_DIR: join(root, 'wrong-folder'),
    CLAUDECODE: '1',
    CLAUDE_CODE_CHILD_SESSION: '1',
    // And what it must leave alone.
    AWS_PROFILE: 'from-shell',
    GITHUB_TOKEN: 'test-value-not-a-token',
  }

  return {
    root,
    home,
    mclaudeHome,
    instanceA,
    instanceB,
    record,
    env,
    configure: (...drafts) => {
      let config = emptyConfig()
      for (const draft of drafts) config = addInstance(config, draft, mclaudeHome)
      saveConfig(mclaudeHome, config)
      return config
    },
    recorded: () => {
      try {
        return JSON.parse(readFileSync(record, 'utf8')) as Recorded
      } catch {
        return null
      }
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

export interface CliResult {
  code: number
  stdout: string
  stderr: string
}

/** Runs mclaude from source, as a separate process, and waits for it. */
export async function runCli(
  sandbox: Sandbox,
  args: string[],
  options: { cwd?: string; env?: Record<string, string>; stdin?: string } = {},
): Promise<CliResult> {
  const child = Bun.spawn([process.execPath, CLI, ...args], {
    cwd: options.cwd ?? sandbox.root,
    env: { ...sandbox.env, ...options.env },
    stdin: options.stdin === undefined ? 'ignore' : new Response(options.stdin),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { code, stdout, stderr }
}

/** Writes a small transcript whose recorded folder is `cwd`, and returns its path. */
export function writeTranscript(configDir: string, sessionId: string, cwd: string): string {
  const folder = join(configDir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  const path = join(folder, `${sessionId}.jsonl`)
  const entry = {
    type: 'user',
    isSidechain: false,
    message: { role: 'user', content: 'Where is the retry logic?' },
    timestamp: '2026-12-01T10:00:00.000Z',
    cwd,
    sessionId,
    version: '2.1.337',
  }
  writeFileSync(path, `${JSON.stringify(entry)}\n`)
  return path
}
