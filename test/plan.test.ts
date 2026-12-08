import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { copyFileSync, cpSync, mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { Config, Instance } from '../src/instances/config.ts'
import { type LaunchInput, planLaunch, withDefaultFlags } from '../src/launch/plan.ts'
import {
  createSandbox,
  PROJECT_A,
  type Sandbox,
  SESSION_A,
  SESSION_B,
  writeTranscript,
} from './helpers/sandbox.ts'

let box: Sandbox
let config: Config
let asked: number

beforeEach(() => {
  box = createSandbox()
  asked = 0
  config = box.configure(
    { name: 'a', configDir: box.instanceA, defaultFlags: ['--dangerously-skip-permissions'] },
    { name: 'b', configDir: box.instanceB, env: { CLAUDE_CODE_USE_BEDROCK: '1' } },
  )
})
afterEach(() => box.cleanup())

function plan(argv: string[], extra: Partial<LaunchInput> = {}) {
  return planLaunch({
    config,
    argv,
    shell: box.env,
    cwd: box.root,
    interactive: false,
    choose: async (current) => {
      asked++
      return current.instances[1] as Instance
    },
    ...extra,
  })
}

describe('which instance', () => {
  test('the one named first', async () => {
    const result = await plan(['b', '--model', 'opus'])
    expect(result.instance.name).toBe('b')
    expect(result.args).toEqual(['--model', 'opus'])
    expect(result.env.CLAUDE_CONFIG_DIR).toBe(box.instanceB)
    expect(result.cwd).toBe(box.root)
  })

  test('only the first word can name an instance', async () => {
    const result = await plan(['a', 'b'])
    expect(result.instance.name).toBe('a')
    expect(result.args).toEqual(['b', '--dangerously-skip-permissions'])
  })

  test('without a name and without a terminal: the default instance', async () => {
    const result = await plan(['-p', 'hello'])
    expect(result.instance.name).toBe('a')
    expect(asked).toBe(0)
  })

  test('without a name, at a terminal: the user is asked', async () => {
    const result = await plan(['--model', 'opus'], { interactive: true })
    expect(asked).toBe(1)
    expect(result.instance.name).toBe('b')
  })

  test('print mode never asks, even at a terminal', async () => {
    const result = await plan(['--print', 'hello'], { interactive: true })
    expect(asked).toBe(0)
    expect(result.instance.name).toBe('a')
  })

  test('a single instance is never asked about', async () => {
    config = { ...config, instances: [config.instances[1] as Instance], defaultInstance: 'b' }
    const result = await plan([], { interactive: true })
    expect(asked).toBe(0)
    expect(result.instance.name).toBe('b')
  })

  test('a bare word that names no instance stops the launch', async () => {
    await expect(plan(['wrk'])).rejects.toThrow(/No instance is named "wrk". Instances: a, b\./)
    await expect(plan(['wrk', '--resume'])).rejects.toThrow(/No instance is named/)
  })

  test('a first word shaped like a key is not repeated in the error', async () => {
    const pasted = 'sk-ant-api03-pasted-by-mistake'
    const failure = await plan([pasted]).catch((error: Error) => error.message)
    expect(failure).toContain('No instance is named that value.')
    expect(failure).not.toContain(pasted)
  })

  test('a prompt, an option or a claude command is not taken for a name', async () => {
    expect((await plan(['fix the login bug'])).args).toEqual([
      'fix the login bug',
      '--dangerously-skip-permissions',
    ])
    expect((await plan(['--continue'])).args).toEqual([
      '--dangerously-skip-permissions',
      '--continue',
    ])
    expect((await plan(['auth', 'status'])).args).toEqual(['auth', 'status'])
    expect((await plan(['--', 'wrk'])).args).toEqual([
      '--dangerously-skip-permissions',
      '--',
      'wrk',
    ])
  })

  test('no instances at all: says how to add one', async () => {
    config = { ...config, instances: [], defaultInstance: null }
    await expect(plan(['work'])).rejects.toThrow(/mclaude instances add ~\/\.claude/)
  })
})

describe('default flags', () => {
  test('come before the options the user types, so those can override them', async () => {
    const result = await plan(['a', '--permission-mode', 'plan', 'do it'])
    expect(result.args).toEqual([
      '--dangerously-skip-permissions',
      '--permission-mode',
      'plan',
      'do it',
    ])
  })

  test('come after a prompt typed first, so a list option cannot swallow the prompt', async () => {
    config = box.configure({
      name: 'a',
      configDir: box.instanceA,
      defaultFlags: ['--model', 'opus', '--add-dir', '/shared/lib'],
    })
    expect((await plan(['a', 'fix it', '--verbose'])).args).toEqual([
      'fix it',
      '--model',
      'opus',
      '--add-dir',
      '/shared/lib',
      '--verbose',
    ])
    expect(withDefaultFlags(['--debug'], ['fix it'])).toEqual(['fix it', '--debug'])
    expect(withDefaultFlags(['--debug'], ['-p', 'fix it'])).toEqual(['--debug', '-p', 'fix it'])
    expect(withDefaultFlags(['--debug'], ['--', '--odd'])).toEqual(['--debug', '--', '--odd'])
    expect(withDefaultFlags([], ['fix it'])).toEqual(['fix it'])
  })

  test('--no-default-flags drops them for this launch and is not passed on', async () => {
    const result = await plan(['a', '--no-default-flags', '--model', 'opus'])
    expect(result.args).toEqual(['--model', 'opus'])
  })

  test('a claude command gets none', async () => {
    expect((await plan(['a', 'auth', 'login'])).args).toEqual(['auth', 'login'])
    expect((await plan(['a', 'plugin', 'list'])).args).toEqual(['plugin', 'list'])
  })
})

describe('environment', () => {
  test('is clean, with the instance folder and its own variables', async () => {
    const result = await plan(['b'])
    expect(result.env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(result.env.ANTHROPIC_BASE_URL).toBeUndefined()
    expect(result.env.CLAUDECODE).toBeUndefined()
    expect(result.env.CLAUDE_CODE_CHILD_SESSION).toBeUndefined()
    expect(result.env.CLAUDE_CODE_USE_BEDROCK).toBe('1')
    expect(result.env.CLAUDE_CONFIG_DIR).toBe(box.instanceB)
    expect(result.env.AWS_PROFILE).toBe('from-shell')
    expect(result.env.GITHUB_TOKEN).toBe('test-value-not-a-token')

    const other = await plan(['a'])
    expect(other.env.CLAUDE_CODE_USE_BEDROCK).toBeUndefined()
    expect(other.env.CLAUDE_CONFIG_DIR).toBe(box.instanceA)
  })

  test('notes a variable the instance expects and the shell lacks', async () => {
    config = box.configure({
      name: 'k',
      configDir: box.instanceA,
      passEnv: ['ANTHROPIC_AUTH_TOKEN'],
    })
    const result = await plan(['k'])
    expect(result.notes).toEqual([
      'Instance "k" takes ANTHROPIC_AUTH_TOKEN from your shell, and your shell does not set it.',
    ])
  })
})

describe('resume', () => {
  test('a short ID resumes in the instance that owns the session, by full ID', async () => {
    const result = await plan(['--resume', '3f2a'])
    expect(result.instance.name).toBe('b')
    expect(result.args).toEqual(['--resume', SESSION_B])
    expect(result.env.CLAUDE_CONFIG_DIR).toBe(box.instanceB)
    expect(asked).toBe(0)
  })

  test('the other forms, with other flags around them', async () => {
    expect((await plan(['-r', 'eb42', '--fork-session'])).args).toEqual([
      '--dangerously-skip-permissions',
      '-r',
      SESSION_A,
      '--fork-session',
    ])
    expect((await plan(['--model', 'opus', '--resume=3F2A91C4'])).args).toEqual([
      '--model',
      'opus',
      `--resume=${SESSION_B}`,
    ])
    expect((await plan(['-r', '3f2a', 'Finish the test'])).args).toEqual([
      '-r',
      SESSION_B,
      'Finish the test',
    ])
  })

  test('starts in the folder the session recorded, when it still exists', async () => {
    const work = realpathSync(box.root)
    const project = join(work, 'my project')
    mkdirSync(project)
    writeTranscript(box.instanceB, 'aaaa1111-2222-4333-8444-555566667777', project)
    const result = await plan(['--resume', 'aaaa1111'], { cwd: box.home })
    expect(result.cwd).toBe(project)
    expect(result.notes).toEqual([`Resuming in ${project}.`])

    // Already there: nothing to say.
    expect((await plan(['--resume', 'aaaa1111'], { cwd: project })).notes).toEqual([])
  })

  test('warns that a relative path typed with the resume is read from the new folder', async () => {
    const project = join(realpathSync(box.root), 'another project')
    mkdirSync(project)
    writeTranscript(box.instanceB, 'bbbb1111-2222-4333-8444-555566667777', project)
    const result = await plan(['--resume', 'bbbb1111', '--add-dir', '../lib'], { cwd: box.home })
    expect(result.notes).toEqual([
      `Resuming in ${project}. Relative paths you typed are read from there.`,
    ])
    expect(result.args).toEqual([
      '--resume',
      'bbbb1111-2222-4333-8444-555566667777',
      '--add-dir',
      '../lib',
    ])
  })

  test('--no-default-flags in front of --resume does not shift what gets replaced', async () => {
    const result = await plan([
      'a',
      '--no-default-flags',
      '--model',
      'opus',
      '--resume',
      'eb42',
      'go on',
    ])
    expect(result.args).toEqual(['--model', 'opus', '--resume', SESSION_A, 'go on'])
  })

  test('a relative transcript path is read from where the command was typed', async () => {
    const result = await plan(['--resume', `projects/-home-user-work-proj-b/${SESSION_B}.jsonl`], {
      cwd: box.instanceB,
    })
    expect(result.instance.name).toBe('b')
  })

  test('stays where it is when that folder is gone, and says so', async () => {
    const result = await plan(['--resume', '3f2a'])
    expect(result.cwd).toBe(box.root)
    expect(result.notes).toEqual([
      `The session's folder /home/user/work/proj-b is gone. Resuming from ${box.root}.`,
    ])
  })

  test('a name goes to Claude Code as typed, in the named or default instance', async () => {
    expect((await plan(['b', '--resume', 'auth-refactor'])).args).toEqual([
      '--resume',
      'auth-refactor',
    ])
    const result = await plan(['--resume', 'Nightly import'])
    expect(result.instance.name).toBe('a')
    expect(result.args).toEqual(['--dangerously-skip-permissions', '--resume', 'Nightly import'])
  })

  test('--resume alone opens the picker of the chosen instance', async () => {
    const result = await plan(['--resume'], { interactive: true })
    expect(asked).toBe(1)
    expect(result.args).toEqual(['--resume'])
  })

  test('an ambiguous short ID lists the candidates', async () => {
    const project = join(box.instanceA, 'projects', PROJECT_A)
    copyFileSync(
      join(project, `${SESSION_A}.jsonl`),
      join(project, 'eb42ffff-2a01-4d01-b3e3-3f9b546bf079.jsonl'),
    )
    await expect(plan(['--resume', 'eb42'])).rejects.toThrow(
      /"eb42" is the start of 2 session IDs[\s\S]*eb4266cd[\s\S]*fixture-renamed/,
    )
  })

  test('a match in several other instances lists them all', async () => {
    const third = join(box.root, 'instance-c')
    cpSync(box.instanceB, third, { recursive: true })
    config = box.configure(
      { name: 'a', configDir: box.instanceA },
      { name: 'b', configDir: box.instanceB },
      { name: 'c', configDir: third },
    )
    // The rows come newest first, and the two copies are equally new, so check each row by itself.
    const failure = await plan(['a', '--resume', '3f2a']).catch((error: Error) => error.message)
    expect(failure).toMatch(/3f2a91c4 {2}b /)
    expect(failure).toMatch(/3f2a91c4 {2}c /)
  })

  test('a session of another instance is pointed out, not passed on as a name', async () => {
    await expect(plan(['a', '--resume', '3f2a'])).rejects.toThrow(
      /Instance "a" has no session that starts with "3f2a"[\s\S]*mclaude --resume 3f2a/,
    )
  })

  test('a transcript path picks the instance that holds it', async () => {
    const path = join(box.instanceB, 'projects', '-home-user-work-proj-b', `${SESSION_B}.jsonl`)
    const result = await plan(['--resume', path])
    expect(result.instance.name).toBe('b')
    expect(result.args).toEqual(['--resume', path])
  })
})
