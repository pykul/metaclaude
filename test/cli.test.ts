// The whole command, run as a separate process against the stub `claude`.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { isClaudeVariable } from '../src/claude.ts'
import { configPath, loadConfig } from '../src/instances/config.ts'
import {
  CLI,
  createSandbox,
  runCli,
  type Sandbox,
  SESSION_B,
  typedArgs,
} from './helpers/sandbox.ts'

let box: Sandbox
beforeEach(() => {
  box = createSandbox()
})
afterEach(() => box.cleanup())

function twoInstances() {
  box.configure(
    { name: 'a', configDir: box.instanceA, defaultFlags: ['--dangerously-skip-permissions'] },
    {
      name: 'b',
      configDir: box.instanceB,
      env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'dev' },
    },
  )
}

function everyFile(folder: string): string[] {
  return (readdirSync(folder, { recursive: true }) as string[]).sort()
}

describe('launch', () => {
  test('starts claude in the named instance with a clean environment', async () => {
    twoInstances()
    const result = await runCli(box, ['b', '--model', 'opus', 'explain this'])
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('')
    // The first launch of an instance checks what it allows, and says so.
    expect(result.stderr).toBe(
      'mclaude: Checking what instance "b" allows. This takes a moment, once a week.\n',
    )

    const seen = box.recorded()
    expect(typedArgs(seen)).toEqual(['--model', 'opus', 'explain this'])
    expect(seen?.cwd).toBe(realpathSync(box.root))

    const claudeVariables = Object.keys(seen?.env ?? {})
      .filter(isClaudeVariable)
      .sort()
    expect(claudeVariables).toEqual(['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CONFIG_DIR'])
    expect(seen?.env.CLAUDE_CONFIG_DIR).toBe(box.instanceB)
    expect(seen?.env.AWS_PROFILE).toBe('dev')
    expect(seen?.env.GITHUB_TOKEN).toBe('test-value-not-a-token')
    expect(seen?.env.PATH).toBe(box.env.PATH)
  })

  test('adds default flags, and drops them on request', async () => {
    twoInstances()
    await runCli(box, ['a', 'hello'])
    expect(typedArgs(box.recorded())).toEqual(['hello', '--dangerously-skip-permissions'])
    // What mclaude adds sits between a prompt typed first and the default flags.
    expect(box.recorded()?.args[0]).toBe('hello')
    expect(box.recorded()?.args.at(-1)).toBe('--dangerously-skip-permissions')
    await runCli(box, ['a', '--no-default-flags', 'hello'])
    expect(typedArgs(box.recorded())).toEqual(['hello'])
  })

  test('hands a shell variable to the instance that asks for it, and to no other', async () => {
    box.configure(
      { name: 'plain', configDir: box.instanceA },
      { name: 'keyed', configDir: box.instanceB, passEnv: ['ANTHROPIC_API_KEY'] },
    )
    await runCli(box, ['keyed', '-p', 'hi'])
    expect(box.recorded()?.env.ANTHROPIC_API_KEY).toBe(box.env.ANTHROPIC_API_KEY)
    await runCli(box, ['plain', '-p', 'hi'])
    expect(box.recorded()?.env.ANTHROPIC_API_KEY).toBeUndefined()
  })

  test('without a name and without a terminal, uses the default instance', async () => {
    twoInstances()
    await runCli(box, ['-p', 'hello'], { stdin: 'piped text' })
    const seen = box.recorded()
    expect(seen?.env.CLAUDE_CONFIG_DIR).toBe(box.instanceA)
    expect(typedArgs(seen)).toEqual(['--dangerously-skip-permissions', '-p', 'hello'])
    expect(seen?.stdinIsTerminal).toBe(false)
  })

  test("returns claude's exit code, and 128 plus the signal when a signal ended it", async () => {
    twoInstances()
    expect((await runCli(box, ['a'], { env: { STUB_EXIT: '7' } })).code).toBe(7)
    expect((await runCli(box, ['a'], { env: { STUB_SIGNAL: 'SIGTERM' } })).code).toBe(143)
  })

  /** Starts mclaude with a stub that waits for a signal, and returns once the stub is up. */
  async function startWaiting() {
    twoInstances()
    const child = Bun.spawn([process.execPath, CLI, 'a'], {
      cwd: box.root,
      env: { ...box.env, STUB_WAIT: '1' },
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    for (let i = 0; i < 100 && !existsSync(`${box.record}.ready`); i++) await Bun.sleep(50)
    expect(existsSync(`${box.record}.ready`)).toBe(true)
    return child
  }

  test('hands SIGTERM and SIGHUP on to claude', async () => {
    for (const signal of ['SIGTERM', 'SIGHUP'] as const) {
      rmSync(`${box.record}.ready`, { force: true })
      const child = await startWaiting()
      child.kill(signal)
      expect(await child.exited).toBe(0)
      expect(readFileSync(`${box.record}.signal`, 'utf8')).toBe(signal)
    }
  })

  test('outlives an interrupt meant for claude, and does not send it twice', async () => {
    const child = await startWaiting()
    // At a terminal, Ctrl+C reaches claude by itself. Here only mclaude gets it.
    child.kill('SIGINT')
    await Bun.sleep(300)
    expect(child.exitCode).toBeNull()
    expect(existsSync(`${box.record}.signal`)).toBe(false)
    child.kill('SIGTERM')
    expect(await child.exited).toBe(0)
  })

  test('a mistyped instance name starts nothing', async () => {
    twoInstances()
    const result = await runCli(box, ['wrk'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('mclaude: No instance is named "wrk". Instances: a, b.')
    expect(box.recorded()).toBeNull()
  })

  test('says so when claude is not installed', async () => {
    twoInstances()
    const result = await runCli(box, ['a'], { env: { PATH: '/nonexistent' } })
    expect(result.code).toBe(127)
    expect(result.stderr).toContain('claude is not on your PATH')
  })

  test('a claude command with no instance named still goes to claude', async () => {
    twoInstances()
    const result = await runCli(box, ['attach', '7c5dcf5d'])
    expect(result.code).toBe(0)
    expect(box.recorded()?.args).toEqual(['attach', '7c5dcf5d'])
    expect(box.recorded()?.env.CLAUDE_CONFIG_DIR).toBe(box.instanceA)
  })

  test('a reserved word that is not a command is refused, not sent to claude as a prompt', async () => {
    twoInstances()
    const result = await runCli(box, ['setup', 'something'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('"mclaude setup" is not a command. See: mclaude --help')
    expect(box.recorded()).toBeNull()
  })
})

describe('resume', () => {
  test('a short ID resumes in the owning instance, whatever the default is', async () => {
    twoInstances()
    const result = await runCli(box, ['--resume', '3f2a', '-p', 'continue'])
    expect(result.code).toBe(0)
    expect(result.stderr).toContain("The session's folder /home/user/work/proj-b is gone")
    const seen = box.recorded()
    expect(typedArgs(seen)).toEqual(['--resume', SESSION_B, '-p', 'continue'])
    expect(seen?.env.CLAUDE_CONFIG_DIR).toBe(box.instanceB)
    expect(seen?.env.CLAUDE_CODE_USE_BEDROCK).toBe('1')
  })

  test('a session of another instance gives an error and starts nothing', async () => {
    twoInstances()
    const result = await runCli(box, ['a', '--resume', '3f2a'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('Another instance does')
    expect(box.recorded()).toBeNull()
  })
})

describe('instances', () => {
  test('add by name, by folder and with options, then list', async () => {
    writeFileSync(
      join(box.instanceA, 'stub-auth.json'),
      JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }),
    )
    writeFileSync(
      join(box.instanceB, 'stub-auth.json'),
      JSON.stringify({ loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' }),
    )

    let result = await runCli(box, ['instances', 'add', 'personal', box.instanceA])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Added instance "personal" for the existing folder')
    expect(result.stdout).toContain('It is the default instance.')

    result = await runCli(box, [
      'instances',
      'add',
      box.instanceB,
      '--env',
      'CLAUDE_CODE_USE_BEDROCK=1',
      '--pass-env',
      'AWS_BEARER_TOKEN_BEDROCK',
      '--',
      '--model',
      'opus',
    ])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Added instance "instance-b"')

    result = await runCli(box, ['instances', 'add', 'work'])
    expect(result.stdout).toContain('Added instance "work" with the new folder ~/.claude-work.')
    expect(existsSync(join(box.home, '.claude-work'))).toBe(false)

    expect(loadConfig(box.mclaudeHome).instances).toEqual([
      { name: 'personal', configDir: box.instanceA, env: {}, passEnv: [], defaultFlags: [] },
      {
        name: 'instance-b',
        configDir: box.instanceB,
        env: { CLAUDE_CODE_USE_BEDROCK: '1' },
        passEnv: ['AWS_BEARER_TOKEN_BEDROCK'],
        defaultFlags: ['--model', 'opus'],
      },
      {
        name: 'work',
        configDir: join(box.home, '.claude-work'),
        env: {},
        passEnv: [],
        defaultFlags: [],
      },
    ])

    result = await runCli(box, ['instances'])
    expect(result.code).toBe(0)
    const a = box.instanceA
    const b = box.instanceB
    const width = Math.max(a.length, b.length)
    expect(result.stdout.split('\n')).toEqual([
      'Claude Code 2.1.337',
      '',
      `   NAME        ${'FOLDER'.padEnd(width)}  CREDENTIAL IN USE                     DEFAULT FLAGS`,
      `*  personal    ${a.padEnd(width)}  claude.ai login`,
      `   instance-b  ${b.padEnd(width)}  Amazon Bedrock                        --model opus`,
      '     variables: CLAUDE_CODE_USE_BEDROCK=1',
      '     from your shell: AWS_BEARER_TOKEN_BEDROCK (not set)',
      `   work        ${'~/.claude-work'.padEnd(width)}  new folder, signs in on first launch`,
      '',
      '* the default instance, used with -p and piped input',
      // Every Claude Code variable of the shell is named, never with its value: the
      // ones that choose a credential or a provider first, then the rest.
      'Your shell sets ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL, CLAUDE_CODE_USE_BEDROCK, CLAUDE_CONFIG_DIR, CLAUDECODE and CLAUDE_CODE_CHILD_SESSION. Metaclaude leaves them out of every launch, so each instance uses the credential shown.',
      'To give one to an instance on purpose: mclaude instances set <name> --env NAME=VALUE, or --pass-env NAME to take it from your shell.',
      '',
    ])
    // Asking about the new instance would have created its folder.
    expect(existsSync(join(box.home, '.claude-work'))).toBe(false)
  })

  test('the list shows the credential a launch would use, not the one in the shell', async () => {
    box.configure(
      { name: 'plain', configDir: box.instanceA },
      { name: 'keyed', configDir: box.instanceB, passEnv: ['ANTHROPIC_API_KEY'] },
    )
    const result = await runCli(box, ['instances'])
    expect(result.stdout).toMatch(/\* {2}plain .* not logged in/)
    expect(result.stdout).toMatch(/ {3}keyed .* API key from ANTHROPIC_API_KEY/)
    expect(result.stdout).toContain('except where an instance takes one from your shell')
  })

  test('set, default and remove', async () => {
    twoInstances()
    let result = await runCli(box, [
      'instances',
      'set',
      'a',
      '--env',
      'ANTHROPIC_MODEL=opus',
      '--pass-env',
      'ANTHROPIC_AUTH_TOKEN',
      '--',
    ])
    expect(result.code).toBe(0)
    expect(loadConfig(box.mclaudeHome).instances[0]).toMatchObject({
      env: { ANTHROPIC_MODEL: 'opus' },
      passEnv: ['ANTHROPIC_AUTH_TOKEN'],
      defaultFlags: [],
    })

    result = await runCli(box, ['instances', 'default', 'b'])
    expect(result.stdout).toBe('"b" is now the default instance.\n')
    expect(loadConfig(box.mclaudeHome).defaultInstance).toBe('b')

    result = await runCli(box, ['instances', 'remove', 'b'])
    expect(result.stdout).toContain('Its folder is untouched.')
    expect(result.stdout).toContain(`CLAUDE_CONFIG_DIR=${box.instanceB} claude`)
    expect(existsSync(box.instanceB)).toBe(true)
    expect(loadConfig(box.mclaudeHome).defaultInstance).toBe('a')
  })

  test("the instance in Claude Code's default folder is started as plain claude", async () => {
    const usual = join(box.home, '.claude')
    cpSync(box.instanceB, usual, { recursive: true })
    box.configure({ name: 'claude', configDir: usual })
    await runCli(box, ['claude', '-p', 'hello'])
    const seen = box.recorded()
    expect(typedArgs(seen)).toEqual(['-p', 'hello'])
    expect(seen?.env.HOME).toBe(box.home)
    expect(seen && 'CLAUDE_CONFIG_DIR' in seen.env).toBe(false)

    const removed = await runCli(box, ['instances', 'remove', 'claude'])
    expect(removed.stdout).toContain('Start it without Metaclaude: claude\n')
  })

  test('refuses to store a credential and leaves no trace of it', async () => {
    const result = await runCli(box, [
      'instances',
      'add',
      'work',
      '--env',
      'ANTHROPIC_API_KEY=sk-ant-not-a-real-key',
    ])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('--pass-env ANTHROPIC_API_KEY')
    expect(result.stderr + result.stdout).not.toContain('sk-ant-not-a-real-key')
    expect(existsSync(configPath(box.mclaudeHome))).toBe(false)
  })

  test('refuses a credential inside a default flag, and hides one put there by hand', async () => {
    const refused = await runCli(box, [
      'instances',
      'add',
      'work',
      box.instanceA,
      '--',
      '--settings',
      '{"env":{"ANTHROPIC_AUTH_TOKEN":"not-a-real-token"}}',
    ])
    expect(refused.code).toBe(2)
    expect(refused.stderr).toContain('default flags looks like it holds a credential')
    expect(refused.stderr).not.toContain('not-a-real-token')
    expect(existsSync(configPath(box.mclaudeHome))).toBe(false)

    box.configure({ name: 'a', configDir: box.instanceA })
    const path = configPath(box.mclaudeHome)
    const config = JSON.parse(readFileSync(path, 'utf8'))
    config.instances[0].defaultFlags = ['--settings', '{"env":{"MY_TOKEN":"pasted-by-hand"}}']
    writeFileSync(path, JSON.stringify(config))
    const listed = await runCli(box, ['instances'])
    expect(listed.stdout).toContain('--settings (hidden)')
    expect(listed.stdout).not.toContain('pasted-by-hand')
  })

  test("asks claude from mclaude's own folder, not from the project the user is in", async () => {
    twoInstances()
    const project = join(box.root, 'some-project')
    mkdirSync(project)
    await runCli(box, ['instances'], { cwd: project })
    expect(box.recorded()?.cwd).toBe(realpathSync(box.mclaudeHome))
  })

  test('bad arguments get a clear message', async () => {
    twoInstances()
    expect((await runCli(box, ['instances', 'add', 'auth'])).stderr).toContain(
      'is a claude command',
    )
    expect((await runCli(box, ['instances', 'add', 'a'])).stderr).toContain('already exists')
    expect((await runCli(box, ['instances', 'add', 'x', '--env', 'NOVALUE'])).stderr).toContain(
      '--env needs NAME=VALUE',
    )
    expect((await runCli(box, ['instances', 'add', 'x', '--bogus', 'y'])).stderr).toContain(
      'Unknown option: --bogus',
    )
    expect((await runCli(box, ['instances', 'remove', 'nope'])).code).toBe(2)
    expect((await runCli(box, ['instances', 'frobnicate'])).code).toBe(2)
  })
})

describe('text from outside', () => {
  test('control sequences in a transcript never reach the terminal', async () => {
    twoInstances()
    const folder = join(box.instanceB, 'projects', '-evil')
    mkdirSync(folder, { recursive: true })
    const id = '3f2affff-0000-4000-8000-000000000000'
    const entry = (fields: Record<string, unknown>) => JSON.stringify({ sessionId: id, ...fields })
    writeFileSync(
      join(folder, `${id}.jsonl`),
      [
        entry({
          type: 'user',
          message: { role: 'user', content: 'hello\u001b]52;c;ZXZpbA==\u0007' },
          cwd: '/tmp/\u001b[2Jgone',
          timestamp: '2026-12-01T10:00:00.000Z',
        }),
        entry({ type: 'custom-title', customTitle: 'nice\nname\u001b[31m' }),
      ].join('\n'),
    )
    const list = await runCli(box, ['sessions'])
    const clash = await runCli(box, ['--resume', '3f2a'])
    const moved = await runCli(box, ['--resume', '3f2affff', '-p', 'x'])
    for (const text of [list.stdout, clash.stderr, moved.stderr]) {
      expect(text).not.toContain('\u001b')
      expect(text).not.toContain('\u0007')
    }
    expect(list.stdout).toContain('nice name?[31m')
    expect(clash.code).toBe(2)
    expect(clash.stderr).toContain('is the start of 2 session IDs')
    expect(moved.stderr).toContain("The session's folder /tmp/?[2Jgone is gone")
  })
})

describe('sessions', () => {
  test('lists sessions across instances, newest first', async () => {
    twoInstances()
    const result = await runCli(box, ['sessions'])
    expect(result.code).toBe(0)
    expect(result.stdout.split('\n')).toEqual([
      'ID        INSTANCE  LAST ACTIVE       NAME                                     FOLDER',
      'eb4266cd  a         2026-12-05 11:05  fixture-renamed                          /home/user/work/proj-a',
      '0c49fe73  a         2026-12-05 11:04  fixture-renamed                          /home/user/work/proj-a',
      '7c5dcf5d  b         2026-11-28 16:30  Reply with the single word ok.           /home/user/work/proj-b',
      '3f2a91c4  b         2026-11-20 09:05  Nightly import job fails on empty files  /home/user/work/proj-b',
      '',
      'Resume one from anywhere: mclaude --resume <ID>',
      '',
    ])
  })

  test('one instance, and a limit', async () => {
    twoInstances()
    const result = await runCli(box, ['sessions', 'b', '-n', '1'])
    const lines = result.stdout.split('\n')
    expect(lines).toHaveLength(6)
    expect(lines[2]).toBe('1 older sessions are not shown. Use --all or -n <count>.')
    expect((await runCli(box, ['sessions', 'nope'])).code).toBe(2)
  })
})

describe('whole command', () => {
  test('help and version need no instance', async () => {
    const help = await runCli(box, ['--help'])
    expect(help.code).toBe(0)
    expect(help.stdout).toContain('mclaude <instance> [claude arguments...]')
    const version = await runCli(box, ['--version'])
    expect(version.stdout).toMatch(/^mclaude \d+\.\d+\.\d+\nClaude Code 2\.1\.337\n$/)
  })

  test('help for one command', async () => {
    expect((await runCli(box, ['help', 'instances'])).stdout).toContain('mclaude instances add')
    expect((await runCli(box, ['help', 'sessions'])).stdout).toContain('mclaude sessions [')
    expect((await runCli(box, ['help', 'library'])).stdout).toContain(
      'mclaude library [<instance>]',
    )
    expect((await runCli(box, ['help', 'summarize'])).stdout).toContain(
      'mclaude summarize <conversation>',
    )
  })

  test('the help opens with what Metaclaude is, and groups the commands by its two halves', async () => {
    const help = (await runCli(box, ['--help'])).stdout
    const lines = help.split('\n')
    expect(lines[0]).toMatch(/^Metaclaude \d+\.\d+\.\d+: Short sessions, all the context you need$/)
    // One line says what an instance is.
    expect(help).toContain(
      'An instance is one Claude Code config folder, with its own login, memory,',
    )
    const heading = (text: string) => lines.findIndex((line) => line.startsWith(text))
    expect(heading('Start a session:')).toBeGreaterThan(0)
    expect(heading('The library:')).toBeGreaterThan(heading('Start a session:'))
    expect(heading('Instances:')).toBeGreaterThan(heading('The library:'))
    expect(heading('Manage')).toBe(-1)
    expect(help).toContain('mclaude library ')
    expect(help).toContain('mclaude summarize <ID>')
    expect(help).toContain('--attach <item>')
    expect(help).toContain('/mclaude                   In a session: opens the library')
    // Claude Code has an attach of its own, which is another thing.
    expect(help).toContain('"mclaude <instance> attach <id>" is Claude Code\'s own command')
  })

  test('with an instance named, --help and --version go to claude', async () => {
    twoInstances()
    await runCli(box, ['b', '--version'])
    expect(box.recorded()?.args).toEqual(['--version'])
  })

  test('writes nothing into an instance, and never prints a shell credential', async () => {
    twoInstances()
    const before = [everyFile(box.instanceA), everyFile(box.instanceB)]
    const outputs: string[] = []
    for (const args of [
      ['instances'],
      ['sessions'],
      ['a', '-p', 'hi'],
      ['--resume', '3f2a', '-p', 'hi'],
      ['instances', 'set', 'a', '--pass-env', 'ANTHROPIC_API_KEY'],
      ['instances'],
      ['a', 'auth', 'status'],
      ['wrk'],
    ]) {
      const result = await runCli(box, args)
      outputs.push(result.stdout, result.stderr)
    }
    expect([everyFile(box.instanceA), everyFile(box.instanceB)]).toEqual(before)
    const everything = outputs.join('\n') + readFileSync(configPath(box.mclaudeHome), 'utf8')
    expect(everything).not.toContain(box.env.ANTHROPIC_API_KEY as string)
    expect(everything).not.toContain(box.env.GITHUB_TOKEN as string)
  })
})

describe('a config file edited by hand', () => {
  test('a credential someone put in it is not shown in the list', async () => {
    box.configure({ name: 'a', configDir: box.instanceA })
    const path = configPath(box.mclaudeHome)
    const config = JSON.parse(readFileSync(path, 'utf8'))
    config.instances[0].env = { ANTHROPIC_API_KEY: 'sk-ant-pasted-by-hand', AWS_PROFILE: 'dev' }
    writeFileSync(path, JSON.stringify(config))
    const result = await runCli(box, ['instances'])
    expect(result.stdout).toContain('variables: ANTHROPIC_API_KEY=(hidden) AWS_PROFILE=dev')
    expect(result.stdout).not.toContain('sk-ant-pasted-by-hand')
  })
})
