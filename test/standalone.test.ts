// A session that Metaclaude did not start: the user installed the plugin in
// an instance and ran plain `claude`. There is no launcher, so the plugin's
// hooks and its mod reach this program with nothing but the session's ID and
// the config folder. These tests call the program the way they do.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '../src/instances/config.ts'
import { type BackgroundSession, mayStillRun } from '../src/launch/background.ts'
import { loadLaunch, runFolder, standaloneLaunchId } from '../src/launch/launches.ts'
import { createSandbox, runCli, type Sandbox, SESSION_A, SESSION_B } from './helpers/sandbox.ts'

const SESSION = '5e551011-0000-4000-8000-000000000001'
const LAUNCH = standaloneLaunchId(SESSION)
const RUN_SH = join(import.meta.dir, '../plugin/hooks/run.sh')

let box: Sandbox
beforeEach(() => {
  box = createSandbox()
  box.configure({ name: 'a', configDir: box.instanceA }, { name: 'b', configDir: box.instanceB })
})
afterEach(() => box.cleanup())

/** Runs one of the plugin's hooks as plain `claude` in instance "b" would: no launch in the environment. */
const hook = (name: string, input: Record<string, unknown>, env: Record<string, string> = {}) =>
  runCli(box, ['hook', name], {
    stdin: JSON.stringify({ session_id: SESSION, cwd: box.root, ...input }),
    env: { CLAUDE_CONFIG_DIR: box.instanceB, ...env },
  })
const contextOf = (stdout: string) =>
  stdout
    ? (JSON.parse(stdout).hookSpecificOutput.additionalContext as string | undefined)
    : undefined
/** Asks as the plugin's mod does in such a session: by the session, not by a launch. */
const ask = async (...words: string[]) =>
  JSON.parse(
    (
      await runCli(box, ['internal', ...words, '--session', SESSION, '--cwd', box.root], {
        env: { CLAUDE_CONFIG_DIR: box.instanceB },
      })
    ).stdout,
  )
const folder = () => runFolder(box.mclaudeHome, LAUNCH)

describe('a session without a launcher', () => {
  test('gets a launch of its own at its start, with what is pinned from its own instance and nothing of another', async () => {
    await runCli(box, ['pin', 'b/skill/release-notes'])
    await runCli(box, ['pin', SESSION_B.slice(0, 8), '--use-for', 'the importer'])
    // A pin from another account's folder. A launcher's session in "b" would get it.
    await runCli(box, ['pin', SESSION_A.slice(0, 8)])

    const result = await hook('session-start', { source: 'startup' })
    expect(result.code).toBe(0)
    const record = loadLaunch(box.mclaudeHome, LAUNCH)
    expect(record).toMatchObject({
      instance: 'b',
      standalone: true,
      sessions: [SESSION],
      cwd: box.root,
    })
    // The process of the session stands where a launcher's would. Here that is the test.
    expect(record?.pid).toBeGreaterThan(0)

    const context = contextOf(result.stdout) ?? ''
    expect(context).toStartWith('[Metaclaude] Conversations attached to this session')
    expect(context).toContain(`- ${SESSION_B.slice(0, 8)} `)
    expect(context).not.toContain(SESSION_A.slice(0, 8))
    // No flag gave the session a plugin for the skill, so it is told where the file is.
    expect(context).toContain('[Metaclaude] Skills attached to this session.')
    expect(context).toContain(`file: ${join(folder(), 'attached/skills/release-notes/SKILL.md')}`)
    expect(existsSync(join(folder(), 'conversations', `b-${SESSION_B}.md`))).toBe(true)
    expect(readdirSync(join(folder(), 'conversations'))).toHaveLength(1)
  })

  test('with nothing pinned, a new session is told nothing, and still has its launch', async () => {
    const result = await hook('session-start', { source: 'startup' })
    expect(result.stdout).toBe('')
    expect(loadLaunch(box.mclaudeHome, LAUNCH)?.standalone).toBe(true)
  })

  test('a folder Metaclaude does not know yet becomes an instance, named after the folder', async () => {
    const other = join(box.root, '.claude-research')
    mkdirSync(other)
    await hook('session-start', { source: 'startup' }, { CLAUDE_CONFIG_DIR: other })
    const config = loadConfig(box.mclaudeHome, box.env)
    expect(config.instances.map((instance) => instance.name)).toEqual(['a', 'b', 'research'])
    expect(loadLaunch(box.mclaudeHome, LAUNCH)?.instance).toBe('research')
  })

  test('the memory hook runs beside the first one, writes nothing, and gives the pinned memory of this instance', async () => {
    await runCli(box, ['pin', 'b/memory/CLAUDE.md'])
    const result = await hook('session-memory', { source: 'startup' })
    expect(contextOf(result.stdout)).toContain(
      '<attached-memory source="CLAUDE.md from instance \'b\'">',
    )
    // It is the reader of the two: the launch is made by the other hook.
    expect(loadLaunch(box.mclaudeHome, LAUNCH)).toBeUndefined()
    expect(existsSync(join(box.mclaudeHome, 'run'))).toBe(false)
  })

  test('the library it opens is its own instance, and an item of another is refused with the way to get it', async () => {
    await hook('session-start', { source: 'startup' })
    const view = await ask('view')
    expect(view.instance).toBe('b')
    expect(view.instances.map((info: { instance: string }) => info.instance)).toEqual(['b'])

    const attached = await ask('attach', SESSION_B.slice(0, 8), '--use-for', 'the importer')
    expect(attached.attached.map((item: { display: string }) => item.display)).toEqual([
      `b/conversation/${SESSION_B.slice(0, 8)}`,
    ])
    expect(loadLaunch(box.mclaudeHome, LAUNCH)?.attached).toHaveLength(1)

    const refused = await ask('attach', SESSION_A.slice(0, 8))
    expect(refused.error).toContain('This session has the library of instance "b" only.')
    expect(refused.error).toContain('mclaude b')
  })

  test('a skill attached on the way is told to the model as a file, since nothing can load it', async () => {
    await hook('session-start', { source: 'startup' })
    const answer = await ask('attach', 'b/skill/release-notes')
    expect(answer.memo).toStartWith('[Metaclaude] Skills attached to this session.')
    expect(answer.memo).toContain(join(folder(), 'attached/skills/release-notes/SKILL.md'))
  })

  test('a resumed session finds what it had attached', async () => {
    await hook('session-start', { source: 'startup' })
    await ask('attach', SESSION_B.slice(0, 8), '--use-for', 'the importer')
    await hook('session-end', { reason: 'prompt_input_exit' })
    expect(existsSync(folder())).toBe(false)

    const again = await hook('session-start', { source: 'resume' })
    expect(contextOf(again.stdout)).toContain('use for: the importer')
    expect(existsSync(join(folder(), 'conversations', `b-${SESSION_B}.md`))).toBe(true)
  })
})

describe('reading what was staged, without a question', () => {
  const allowed = (stdout: string) =>
    stdout ? JSON.parse(stdout).hookSpecificOutput.permissionDecision : undefined

  test("a file in the session's own launch folder is allowed, and nothing else is answered for", async () => {
    await runCli(box, ['pin', SESSION_B.slice(0, 8)])
    await hook('session-start', { source: 'startup' })
    const copy = join(folder(), 'conversations', `b-${SESSION_B}.md`)

    const read = await hook('allow-read', { tool_name: 'Read', tool_input: { file_path: copy } })
    expect(JSON.parse(read.stdout).hookSpecificOutput).toEqual({
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: 'A copy that Metaclaude staged for this session.',
    })
    // Grep and Glob name a folder or a file as `path`.
    const grep = await hook('allow-read', {
      tool_name: 'Grep',
      tool_input: { pattern: 'importer', path: join(folder(), 'conversations') },
    })
    expect(allowed(grep.stdout)).toBe('allow')

    // Any other path gets no answer, so Claude Code decides as it would without the plugin.
    for (const path of [
      join(box.instanceB, '.credentials.json'),
      join(box.mclaudeHome, 'run', '0123456789abcdef', 'x.md'),
      join(box.mclaudeHome, 'config.json'),
      `${folder()}-other/x.md`,
      join(folder(), '..', '..', 'pins.json'),
    ]) {
      const other = await hook('allow-read', { tool_name: 'Read', tool_input: { file_path: path } })
      expect(other.stdout).toBe('')
    }
  })

  test('a session that the launcher started is not answered for: it has a setting', async () => {
    await hook('session-start', { source: 'startup' })
    const copy = join(folder(), 'context.md')
    const result = await hook(
      'allow-read',
      { tool_name: 'Read', tool_input: { file_path: copy } },
      { MCLAUDE_LAUNCH: '0123456789abcdef' },
    )
    expect(result.stdout).toBe('')
  })
})

describe('the end of a session without a launcher', () => {
  test('removes what was staged, as a launcher does for its own', async () => {
    await runCli(box, ['pin', SESSION_B.slice(0, 8)])
    await hook('session-start', { source: 'startup' })
    expect(existsSync(folder())).toBe(true)
    await hook('session-end', { reason: 'prompt_input_exit' })
    expect(existsSync(folder())).toBe(false)
    // The launch is remembered, so a resume finds it.
    expect(loadLaunch(box.mclaudeHome, LAUNCH)?.sessions).toEqual([SESSION])
  })

  test('a background session is left alone when its process ends: the session lives on', async () => {
    const job = { CLAUDE_JOB_DIR: join(box.instanceB, 'jobs', 'ab12cd34') }
    await hook('session-start', { source: 'fork' }, job)
    expect(loadLaunch(box.mclaudeHome, LAUNCH)?.jobs).toEqual(['ab12cd34'])
    await hook('session-end', { reason: 'other' }, job)
    expect(existsSync(folder())).toBe(true)
  })

  test('one that ended without saying so is swept when Claude Code no longer lists it', async () => {
    await hook('session-start', { source: 'startup' })
    const record = loadLaunch(box.mclaudeHome, LAUNCH)
    if (!record) throw new Error('no launch')
    const config = loadConfig(box.mclaudeHome, box.env)
    const listed = (sessions: BackgroundSession[] | null) => async () => sessions
    const inTerminal: BackgroundSession = {
      kind: 'interactive',
      id: '',
      sessionId: SESSION,
      cwd: box.root,
      startedAt: 1,
    }
    expect(await mayStillRun(config, record, listed([inTerminal]))).toBe(true)
    expect(await mayStillRun(config, record, listed([]))).toBe(false)
    // When Claude Code cannot say, it is kept for two days and then let go.
    const made = Date.parse(record.createdAt)
    const day = 24 * 60 * 60 * 1000
    expect(await mayStillRun(config, record, listed(null), made + day)).toBe(true)
    expect(await mayStillRun(config, record, listed(null), made + 3 * day)).toBe(false)
  })
})

describe("the script the plugin's hooks start the program through", () => {
  const input = JSON.stringify({ session_id: SESSION, tool_input: { file_path: '/x/run/y' } })
  /** Runs `run.sh` with a stand-in program that notes how it was called. */
  async function run(
    args: string[],
    env: Record<string, string>,
    stdin = input,
  ): Promise<{ code: number; log: string }> {
    const log = join(box.root, 'program.log')
    const child = Bun.spawn(['sh', RUN_SH, ...args], {
      stdin: new Response(stdin),
      stdout: 'pipe',
      stderr: 'pipe',
      env: { PATH: '/usr/bin:/bin', HOME: join(box.root, 'home'), LOG: log, ...env },
    })
    const code = await child.exited
    return { code, log: existsSync(log) ? readFileSync(log, 'utf8') : '' }
  }
  const program = (path: string) => {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '#!/bin/sh\necho "$0 $*: $(cat)" >> "$LOG"\n')
    chmodSync(path, 0o755)
    return path
  }

  test('uses the program a launcher named, then the PATH, then where the installer puts it', async () => {
    const named = program(join(box.root, 'named/mclaude'))
    const onPath = program(join(box.root, 'tools/mclaude'))
    const installed = program(join(box.root, 'home/.local/bin/mclaude'))
    const path = `${join(box.root, 'tools')}:/usr/bin:/bin`

    expect((await run(['session-start'], { MCLAUDE_BIN: named, PATH: path })).log).toStartWith(
      `${named} hook session-start: `,
    )
    writeFileSync(join(box.root, 'program.log'), '')
    expect((await run(['session-start'], { PATH: path })).log).toStartWith(
      `${onPath} hook session-start: `,
    )
    writeFileSync(join(box.root, 'program.log'), '')
    const last = await run(['session-memory'], {})
    expect(last.log).toStartWith(`${installed} hook session-memory: `)
    // The hook's input reaches the program.
    expect(last.log).toContain(SESSION)
  })

  test('does nothing, quietly, where the program is not installed', async () => {
    const result = await run(['session-start'], {})
    expect(result).toEqual({ code: 0, log: '' })
  })

  test("before a file is read, the program is started only for a path that could be the session's", async () => {
    program(join(box.root, 'home/.local/bin/mclaude'))
    // This hook runs before every Read, Grep and Glob of the session.
    const elsewhere = JSON.stringify({
      session_id: SESSION,
      tool_input: { file_path: '/work/a.ts' },
    })
    expect((await run(['allow-read'], {}, elsewhere)).log).toBe('')
    expect((await run(['allow-read'], {})).log).toContain('hook allow-read: ')
    // In a launcher's session it is never started: a setting allows the folder.
    writeFileSync(join(box.root, 'program.log'), '')
    expect((await run(['allow-read'], { MCLAUDE_LAUNCH: '0123456789abcdef' })).log).toBe('')
    expect((await run(['session-end'], { MCLAUDE_LAUNCH: '0123456789abcdef' })).log).toBe('')
  })
})

describe('the marketplace in this repository', () => {
  test('offers the plugin under the name its own manifest has, from the folder it is in', () => {
    const root = join(import.meta.dir, '..')
    const marketplace = JSON.parse(
      readFileSync(join(root, '.claude-plugin/marketplace.json'), 'utf8'),
    )
    const plugin = JSON.parse(readFileSync(join(root, 'plugin/.claude-plugin/plugin.json'), 'utf8'))
    expect(marketplace.name).toBe('metaclaude')
    expect(marketplace.plugins).toHaveLength(1)
    expect(marketplace.plugins[0].name).toBe(plugin.name)
    expect(marketplace.plugins[0].source).toBe('./plugin')
    expect(plugin.name).toBe('mclaude')
  })
})
