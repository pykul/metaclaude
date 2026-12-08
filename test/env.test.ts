import { describe, expect, test } from 'bun:test'
import { choosesCredential, isClaudeVariable } from '../src/claude.ts'
import type { Instance } from '../src/instances/config.ts'
import { cleanEnvironment } from '../src/launch/env.ts'

function instance(extra: Partial<Instance> = {}): Instance {
  return { name: 'work', configDir: '/cfg/work', env: {}, passEnv: [], defaultFlags: [], ...extra }
}

const shell = {
  PATH: '/usr/bin',
  HOME: '/home/user',
  HTTPS_PROXY: 'http://proxy:8080',
  GITHUB_TOKEN: 'gh-value',
  AWS_PROFILE: 'shell-profile',
  ANTHROPIC_API_KEY: 'key-value',
  ANTHROPIC_AUTH_TOKEN: 'token-value',
  ANTHROPIC_BASE_URL: 'https://proxy.example',
  ANTHROPIC_MODEL: 'opus',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-value',
  CLAUDE_CODE_USE_BEDROCK: '1',
  CLAUDE_CONFIG_DIR: '/cfg/other',
  CLAUDECODE: '1',
  CLAUDE_CODE_CHILD_SESSION: '1',
  CLAUDE_CODE_SESSION_ID: 'abc',
  MCLAUDE_HOME: '/tmp/mc',
  UNSET: undefined,
}

describe('cleanEnvironment', () => {
  test('removes every Claude Code variable the shell sets', () => {
    const { env, removed } = cleanEnvironment(shell, instance())
    const left = Object.keys(env).filter((name) => isClaudeVariable(name))
    expect(left).toEqual(['CLAUDE_CONFIG_DIR'])
    expect(removed).toEqual([
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_AUTH_TOKEN',
      'ANTHROPIC_BASE_URL',
      'ANTHROPIC_MODEL',
      'CLAUDECODE',
      'CLAUDE_CODE_CHILD_SESSION',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'CLAUDE_CODE_SESSION_ID',
      'CLAUDE_CODE_USE_BEDROCK',
      'CLAUDE_CONFIG_DIR',
    ])
  })

  test('points claude at the instance folder, whatever the shell says', () => {
    expect(cleanEnvironment(shell, instance()).env.CLAUDE_CONFIG_DIR).toBe('/cfg/work')
  })

  test('passes everything else through', () => {
    const { env } = cleanEnvironment(shell, instance())
    expect(env.PATH).toBe('/usr/bin')
    expect(env.HOME).toBe('/home/user')
    expect(env.HTTPS_PROXY).toBe('http://proxy:8080')
    expect(env.GITHUB_TOKEN).toBe('gh-value')
    expect(env.AWS_PROFILE).toBe('shell-profile')
    expect(env.MCLAUDE_HOME).toBe('/tmp/mc')
    expect('UNSET' in env).toBe(false)
  })

  test("adds the instance's own variables, over the shell's", () => {
    const { env } = cleanEnvironment(
      shell,
      instance({ env: { CLAUDE_CODE_USE_VERTEX: '1', AWS_PROFILE: 'instance-profile' } }),
    )
    expect(env.CLAUDE_CODE_USE_VERTEX).toBe('1')
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBeUndefined()
    expect(env.AWS_PROFILE).toBe('instance-profile')
  })

  test('hands on a variable the instance takes from the shell, and only that one', () => {
    const result = cleanEnvironment(shell, instance({ passEnv: ['ANTHROPIC_API_KEY'] }))
    expect(result.env.ANTHROPIC_API_KEY).toBe('key-value')
    expect(result.env.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
    expect(result.passed).toEqual(['ANTHROPIC_API_KEY'])
    expect(result.removed).not.toContain('ANTHROPIC_API_KEY')
  })

  test('reports a variable the instance expects and the shell does not set', () => {
    const result = cleanEnvironment(shell, instance({ passEnv: ['ANTHROPIC_FOUNDRY_API_KEY'] }))
    expect(result.missing).toEqual(['ANTHROPIC_FOUNDRY_API_KEY'])
    expect('ANTHROPIC_FOUNDRY_API_KEY' in result.env).toBe(false)
  })

  test('an instance variable cannot move the config folder', () => {
    const { env } = cleanEnvironment(shell, instance({ env: { CLAUDE_CONFIG_DIR: '/elsewhere' } }))
    expect(env.CLAUDE_CONFIG_DIR).toBe('/cfg/work')
  })

  test('the default folder is not named, so claude runs exactly as it does without mclaude', () => {
    // Named, Claude Code keeps a second state file for the folder: other
    // trusted folders, other MCP servers, the first-run questions again.
    const usual = instance({ name: 'claude', configDir: '/home/user/.claude' })
    const { env, removed } = cleanEnvironment(shell, usual)
    expect('CLAUDE_CONFIG_DIR' in env).toBe(false)
    expect(removed).toContain('CLAUDE_CONFIG_DIR')
    // Not even when the instance tries to set it.
    const forced = { ...usual, env: { CLAUDE_CONFIG_DIR: '/home/user/.claude' } }
    expect('CLAUDE_CONFIG_DIR' in cleanEnvironment(shell, forced).env).toBe(false)
    // A folder that only looks like it is named as usual.
    const other = instance({ configDir: '/home/user/.claude-work' })
    expect(cleanEnvironment(shell, other).env.CLAUDE_CONFIG_DIR).toBe('/home/user/.claude-work')
    expect(cleanEnvironment({ ...shell, HOME: '/home/else' }, usual).env.CLAUDE_CONFIG_DIR).toBe(
      '/home/user/.claude',
    )
  })

  test('does not change the environment it was given', () => {
    const before = { ...shell }
    cleanEnvironment(shell, instance({ env: { A: 'b' }, passEnv: ['ANTHROPIC_API_KEY'] }))
    expect(shell).toEqual(before)
  })
})

describe('isClaudeVariable', () => {
  test('matches the three name families and nothing near them', () => {
    for (const name of ['CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_EFFORT', 'ANTHROPIC_API_KEY']) {
      expect(isClaudeVariable(name)).toBe(true)
    }
    for (const name of ['MCLAUDE_HOME', 'CLAUDE', 'MY_ANTHROPIC_KEY', 'AWS_PROFILE', 'PATH']) {
      expect(isClaudeVariable(name)).toBe(false)
    }
  })
})

describe('choosesCredential', () => {
  test('names the variables that pick a credential or provider', () => {
    expect(choosesCredential('ANTHROPIC_API_KEY')).toBe(true)
    expect(choosesCredential('CLAUDE_CODE_USE_FOUNDRY')).toBe(true)
    expect(choosesCredential('CLAUDE_CODE_USE_POWERSHELL_TOOL')).toBe(false)
    expect(choosesCredential('CLAUDE_CODE_SESSION_ID')).toBe(false)
  })
})
