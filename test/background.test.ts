// A session can outlive its terminal: `claude` returns to the launcher while
// the session runs on in the background. What its launch staged then stays,
// until Claude Code no longer lists the session. The stub `claude` plays it:
// it starts a background session, lists it, and exits.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '../src/instances/config.ts'
import {
  type BackgroundSession,
  backgroundLine,
  backgroundOf,
  leftRunning,
  mayStillRun,
  parseSessions,
} from '../src/launch/background.ts'
import { incognitoFolder } from '../src/launch/incognito.ts'
import {
  handoffName,
  type LaunchRecord,
  loadLaunch,
  recordSession,
  removeStaleRuns,
  runFolder,
  saveLaunch,
} from '../src/launch/launches.ts'
import { createSandbox, runCli, type Sandbox } from './helpers/sandbox.ts'

let box: Sandbox
let asked: string
beforeEach(() => {
  box = createSandbox()
  asked = join(box.root, 'agents.log')
  box.configure({ name: 'a', configDir: box.instanceA }, { name: 'b', configDir: box.instanceB })
})
afterEach(() => box.cleanup())

const JOB = 'ab12cd34'
const MOVED = 'ab12cd34-0000-4000-8000-000000000001'

const launch = (args: string[], env: Record<string, string> = {}) =>
  runCli(box, args, { env: { STUB_RUN_HOOK: '1', STUB_AGENTS_LOG: asked, ...env } })
/** A launch whose session is sent to the background, as after `/bg`. */
const toBackground = (env: Record<string, string> = {}) =>
  launch(['a', '-p', 'hello'], { STUB_BACKGROUND: JOB, STUB_BACKGROUND_SESSION: MOVED, ...env })
const launchId = () => box.recorded()?.env.MCLAUDE_LAUNCH as string
/** What a launch said, without the line of the weekly check of what the instance allows. */
const said = (result: { stderr: string }) =>
  result.stderr.split('\n').filter((line) => line && !line.includes('Checking what instance'))
/** How often Claude Code was asked for its list of sessions. */
const questions = () =>
  existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n').filter(Boolean) : []
/** What Claude Code lists for instance "a" from now on. */
const list = (entries: unknown[]) =>
  writeFileSync(join(box.instanceA, 'stub-agents.json'), JSON.stringify(entries))

describe('a session that is sent to the background', () => {
  test('keeps what its launch staged, and the launcher says how to step back in', async () => {
    await runCli(box, ['pin', 'b/skill/release-notes'])
    const result = await toBackground()
    expect(result.code).toBe(0)
    const id = launchId()
    // Claude Code's own hint, `claude attach`, finds only a session of the default folder.
    expect(said(result)).toEqual([
      `mclaude: The session is running in the background. Step back in with: mclaude a attach ${JOB}.`,
    ])
    // The hook of the background session noted it under the launch, with the ID it is listed by.
    const record = loadLaunch(box.mclaudeHome, id)
    expect(record?.jobs).toEqual([JOB])
    expect(record?.sessions).toContain(MOVED)
    // The folder as the process sees it: on a Mac the temporary folder is reached through a link.
    expect(record?.cwd).toBe(realpathSync(box.root))
    // Nothing was removed under it: the attached skill is still where the session loads it from.
    expect(existsSync(join(runFolder(box.mclaudeHome, id), 'attached/skills/release-notes'))).toBe(
      true,
    )
  })

  test('an ordinary session ends with its terminal: Claude Code is asked once, and the folder goes', async () => {
    const result = await launch(['a', '-p', 'hello'])
    expect(said(result)).toEqual([])
    expect(existsSync(runFolder(box.mclaudeHome, launchId()))).toBe(false)
    expect(loadLaunch(box.mclaudeHome, launchId())?.jobs).toEqual([])
    // The supported way to read session state from outside, and with the finished ones.
    expect(questions()).toEqual(['agents --json --all'])
  })

  test('its folder stays through later launches while Claude Code lists it, stopped or not', async () => {
    await toBackground()
    const first = launchId()
    const folder = runFolder(box.mclaudeHome, first)

    await launch(['a', '-p', 'another'])
    expect(existsSync(folder)).toBe(true)
    // Stopped, it can be started again from the list, and would look for its folder.
    list([{ id: JOB, kind: 'background', cwd: box.root, startedAt: 1, state: 'stopped' }])
    await launch(['b', '-p', 'another'])
    expect(existsSync(folder)).toBe(true)

    // Removed from Claude Code's list, it is gone, and the next start of anything tidies up.
    list([])
    await launch(['b', '-p', 'another'])
    expect(existsSync(folder)).toBe(false)
    // It is not asked about again.
    expect(loadLaunch(box.mclaudeHome, first)?.jobs).toEqual([])
    expect(loadLaunch(box.mclaudeHome, first)?.sessions).toContain(MOVED)
  })

  test('when Claude Code cannot say, a launch that had a background session keeps everything', async () => {
    const result = await toBackground({ STUB_AGENTS_FAIL: '1' })
    const first = launchId()
    expect(result.stderr).toContain(
      'Claude Code could not say whether the session still runs in the background, so what it has attached is kept.',
    )
    expect(result.stderr).toContain(`mclaude a attach ${JOB}`)
    expect(existsSync(runFolder(box.mclaudeHome, first))).toBe(true)
    // Nor does a later sweep remove it, as long as there is no answer.
    await launch(['a', '-p', 'another'], { STUB_AGENTS_FAIL: '1' })
    expect(existsSync(runFolder(box.mclaudeHome, first))).toBe(true)
    // That later session never had a background session, so it ended with its terminal.
    expect(existsSync(runFolder(box.mclaudeHome, launchId()))).toBe(false)
  })

  test('where the instance runs no hook, a background session that began in the launch is taken as its own', async () => {
    const result = await toBackground({ STUB_REFUSE_HOOKS: '1', STUB_BACKGROUND_NO_HOOK: '1' })
    expect(loadConfig(box.mclaudeHome, box.env).instances[0]?.policy?.hooks).toBe(false)
    expect(result.stderr).toContain(`Step back in with: mclaude a attach ${JOB}.`)
    expect(loadLaunch(box.mclaudeHome, launchId())?.jobs).toEqual([JOB])
    expect(existsSync(runFolder(box.mclaudeHome, launchId()))).toBe(true)
  })
})

describe('what a launch left running', () => {
  const ID = '0123456789abcdef'
  const record = (more: Partial<LaunchRecord> = {}): LaunchRecord => ({
    id: ID,
    instance: 'a',
    incognito: false,
    pid: 0,
    createdAt: '2026-12-06T10:00:00.000Z',
    attached: [],
    sessions: [],
    jobs: [],
    cwd: '/work/importer',
    standalone: false,
    ...more,
  })
  const session = (more: Partial<BackgroundSession> = {}): BackgroundSession => ({
    kind: 'background',
    id: JOB,
    sessionId: MOVED,
    cwd: '/work/importer',
    startedAt: Date.parse('2026-12-06T10:05:00.000Z'),
    ...more,
  })
  const config = () => loadConfig(box.mclaudeHome, box.env)

  test('is told by the ID the hook noted, or by a session the launch had', async () => {
    const listed = async () => [session(), session({ id: 'zz99', sessionId: 'someone-elses' })]
    expect(await backgroundOf(config(), record({ jobs: [JOB] }), listed)).toEqual([session()])
    // `/clear` in a background session gives it a new session, and the ID stays.
    const cleared = async () => [session({ sessionId: 'a-new-one' })]
    expect(await backgroundOf(config(), record({ jobs: [JOB] }), cleared)).toHaveLength(1)
    expect(await backgroundOf(config(), record({ sessions: [MOVED] }), listed)).toEqual([session()])
    expect(await backgroundOf(config(), record(), listed)).toEqual([])
  })

  test('without an answer it is unknown for a launch that had one, and nothing for one that never did', async () => {
    const silent = async () => null
    expect(await backgroundOf(config(), record({ jobs: [JOB] }), silent)).toBe('unknown')
    expect(await mayStillRun(config(), record({ jobs: [JOB] }), silent)).toBe(true)
    expect(await backgroundOf(config(), record(), silent)).toEqual([])
    expect(await mayStillRun(config(), record(), silent)).toBe(false)
    // An instance that Metaclaude no longer knows cannot be asked either.
    expect(await mayStillRun(config(), record({ instance: 'gone', jobs: [JOB] }), silent)).toBe(
      true,
    )
  })

  test('a session the hook has not claimed yet is waited for, a moment', async () => {
    saveLaunch(box.mclaudeHome, record())
    // The hook of the background session runs while the launcher waits.
    let waits = 0
    const wait = async () => {
      if (++waits === 2) recordSession(box.mclaudeHome, ID, MOVED, JOB)
    }
    const running = await leftRunning(
      box.mclaudeHome,
      config(),
      ID,
      async () => [session()],
      true,
      wait,
    )
    expect(running).toEqual([session()])
    expect(waits).toBe(2)
    expect(loadLaunch(box.mclaudeHome, ID)?.jobs).toEqual([JOB])
  })

  test("one that nobody claims is not the launch's: agent view started it, or another launch has it", async () => {
    saveLaunch(box.mclaudeHome, record())
    let waited = 0
    const wait = async (ms: number) => {
      waited += ms
    }
    const unclaimed = async () => [session()]
    expect(await leftRunning(box.mclaudeHome, config(), ID, unclaimed, true, wait)).toEqual([])
    // It gave up after about three seconds, not at once and not for long.
    expect(waited).toBeGreaterThanOrEqual(2500)
    expect(waited).toBeLessThanOrEqual(3500)

    // One in another folder, or from before the launch, is not waited for at all.
    waited = 0
    const elsewhere = async () => [
      session({ cwd: '/work/billing' }),
      session({ id: 'old1', startedAt: Date.parse('2026-12-06T09:00:00.000Z') }),
    ]
    expect(await leftRunning(box.mclaudeHome, config(), ID, elsewhere, true, wait)).toEqual([])
    expect(waited).toBe(0)

    // Nor is one that another launch has.
    const other = 'fedcba9876543210'
    saveLaunch(box.mclaudeHome, record({ id: other }))
    recordSession(box.mclaudeHome, other, MOVED, JOB)
    expect(await leftRunning(box.mclaudeHome, config(), ID, unclaimed, false, wait)).toEqual([])
  })

  test('the list of sessions is read as Claude Code prints it', () => {
    const printed = JSON.stringify([
      { pid: 1, cwd: '/w', kind: 'interactive', startedAt: 5, sessionId: 's-1', status: 'idle' },
      {
        pid: 2,
        id: '7bfb06ed',
        cwd: '/w',
        kind: 'background',
        startedAt: 7,
        sessionId: 's-2',
        name: 'say hi',
        status: 'idle',
        state: 'blocked',
      },
      { id: 'no-session', cwd: '/w', kind: 'background', startedAt: 9, state: 'stopped' },
      { id: '../etc', kind: 'background' },
      'not an entry',
    ])
    // A background session has the ID it is attached by. One in a terminal has none.
    expect(parseSessions(printed)).toEqual([
      { kind: 'interactive', id: '', sessionId: 's-1', cwd: '/w', startedAt: 5 },
      { kind: 'background', id: '7bfb06ed', sessionId: 's-2', cwd: '/w', startedAt: 7 },
      { kind: 'background', id: 'no-session', sessionId: '', cwd: '/w', startedAt: 9 },
    ])
    expect(parseSessions('[]')).toEqual([])
    // Anything else is no answer.
    expect(
      parseSessions("'claude agents --json' is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW."),
    ).toBe(null)
    expect(parseSessions('{"sessions":[]}')).toBe(null)
  })

  test('the line names the command that reaches the instance, and counts the others', () => {
    expect(backgroundLine('work', ['7bfb06ed'])).toBe(
      'The session is running in the background. Step back in with: mclaude work attach 7bfb06ed.',
    )
    expect(backgroundLine('work', ['7bfb06ed', 'c0ffee00'])).toBe(
      'The session is running in the background. Step back in with: mclaude work attach 7bfb06ed. 1 more runs there too: mclaude work agents',
    )
  })
})

describe('an incognito session', () => {
  test('of either kind cannot go to the background: Claude Code is told so for that session', async () => {
    await launch(['a', '--incognito', '-p', 'hello'])
    expect(box.recorded()?.env.CLAUDE_CODE_DISABLE_AGENT_VIEW).toBe('1')
    await launch(['a', '--incognito=separate', '-p', 'hello'])
    expect(box.recorded()?.env.CLAUDE_CODE_DISABLE_AGENT_VIEW).toBe('1')
    expect(box.recorded()?.env.CLAUDE_CONFIG_DIR).toBe(incognitoFolder(box.mclaudeHome, 'a'))
    // It ended with its terminal, so nobody is asked, and its folder is emptied.
    expect(questions()).toEqual([])
    expect(readdirSync(incognitoFolder(box.mclaudeHome, 'a'))).toEqual([])

    await launch(['a', '-p', 'hello'])
    expect(box.recorded()?.env.CLAUDE_CODE_DISABLE_AGENT_VIEW).toBeUndefined()
  })

  test('a command in the incognito folder gets the switch too, so `--bg` starts nothing there', async () => {
    await launch(['a', '--incognito=separate', '--bg', 'do it'])
    expect(box.recorded()?.args).toEqual(['--bg', 'do it'])
    expect(box.recorded()?.env.CLAUDE_CODE_DISABLE_AGENT_VIEW).toBe('1')
  })
})

describe('uninstall', () => {
  test('waits for a session in the background, and says how to stop it', async () => {
    await toBackground()
    const refused = await runCli(box, ['uninstall', '--yes'])
    expect(refused.code).toBe(2)
    expect(refused.stderr).toContain(
      'A session that Metaclaude started may still run in the background.',
    )
    // The command that ends it: it stops the session and keeps its conversation.
    expect(refused.stderr).toContain(`  mclaude a rm ${JOB}`)
    expect(existsSync(box.mclaudeHome)).toBe(true)

    // Once Claude Code no longer lists it, nothing is in the way.
    list([])
    const done = await runCli(box, ['uninstall', '--yes'])
    expect(done.code).toBe(0)
    expect(existsSync(join(box.mclaudeHome, 'run'))).toBe(false)
  })

  test('also waits when Claude Code cannot say', async () => {
    await toBackground()
    const refused = await runCli(box, ['uninstall', '--yes'], { env: { STUB_AGENTS_FAIL: '1' } })
    expect(refused.code).toBe(2)
    expect(refused.stderr).toContain(`  mclaude a rm ${JOB}`)
  })
})

describe('what a killed screen leaves', () => {
  test('its small files go when their launcher is gone, and stay while it runs', async () => {
    const run = join(box.mclaudeHome, 'run')
    mkdirSync(run, { recursive: true })
    const dead = handoffName('home', 111)
    const alive = handoffName('screen', 222)
    const question = handoffName('question', 111)
    // A file with no process in its name is not a handoff file, whatever it is called.
    const other = 'home-00000000deadbeef.json'
    for (const name of [dead, alive, question, other, 'notes.json']) {
      writeFileSync(join(run, name), '{}')
    }
    // Every handoff file has its launcher's process in its name.
    expect(dead).toMatch(/^home-111-[a-f0-9]{16}\.json$/)
    expect(alive).toMatch(/^screen-222-[a-f0-9]{16}\.json$/)
    expect(question).toMatch(/^question-111-[a-f0-9]{16}\.json$/)

    await removeStaleRuns(box.mclaudeHome, (pid) => pid === 222)
    // A file that is not Metaclaude's own stays.
    expect(readdirSync(run).sort()).toEqual([alive, other, 'notes.json'].sort())
  })
})
