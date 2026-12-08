import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLAUDE_SUBCOMMANDS } from '../src/claude.ts'
import { nameFromFolder } from '../src/instances/command.ts'
import {
  addInstance,
  changeInstance,
  checkInstanceName,
  configPath,
  emptyConfig,
  loadConfig,
  removeInstance,
  saveConfig,
  setDefaultInstance,
} from '../src/instances/config.ts'
import { flagHoldsSecret, looksSecret, quoted } from '../src/instances/secrets.ts'
import { OWN_COMMANDS } from '../src/names.ts'
import { createSandbox, type Sandbox } from './helpers/sandbox.ts'

let box: Sandbox
beforeEach(() => {
  box = createSandbox()
})
afterEach(() => box.cleanup())

describe('config file', () => {
  test('a missing file is an empty config', () => {
    expect(loadConfig(box.mclaudeHome)).toEqual(emptyConfig())
  })

  test('saves and loads instances, readable by the user only', () => {
    const config = addInstance(
      emptyConfig(),
      {
        name: 'work',
        configDir: box.instanceA,
        env: { CLAUDE_CODE_USE_BEDROCK: '1' },
        passEnv: ['AWS_BEARER_TOKEN_BEDROCK'],
        defaultFlags: ['--dangerously-skip-permissions'],
      },
      box.mclaudeHome,
    )
    saveConfig(box.mclaudeHome, config)
    expect(loadConfig(box.mclaudeHome)).toEqual(config)
    expect(statSync(configPath(box.mclaudeHome)).mode & 0o777).toBe(0o600)
    expect(statSync(box.mclaudeHome).mode & 0o777).toBe(0o700)
  })

  test('stores the name of a shell variable, never its value', () => {
    box.configure({ name: 'work', configDir: box.instanceA, passEnv: ['ANTHROPIC_API_KEY'] })
    const text = readFileSync(configPath(box.mclaudeHome), 'utf8')
    expect(text).toContain('ANTHROPIC_API_KEY')
    expect(text).not.toContain(box.env.ANTHROPIC_API_KEY as string)
  })

  test('refuses broken JSON and a newer format, with the file named', () => {
    mkdirSync(box.mclaudeHome, { recursive: true })
    writeFileSync(configPath(box.mclaudeHome), '{ not json')
    expect(() => loadConfig(box.mclaudeHome)).toThrow(/not valid JSON/)
    writeFileSync(configPath(box.mclaudeHome), JSON.stringify({ version: 99, instances: [] }))
    expect(() => loadConfig(box.mclaudeHome)).toThrow(/newer Metaclaude/)
  })

  test('leaves no temporary file behind', () => {
    box.configure({ name: 'work', configDir: box.instanceA })
    box.configure(
      { name: 'work', configDir: box.instanceA },
      { name: 'b', configDir: box.instanceB },
    )
    expect(readdirSync(box.mclaudeHome)).toEqual(['config.json'])
  })

  test('a file edited by hand: "~" is expanded, and a relative folder is refused', () => {
    const write = (instances: unknown[]) => {
      mkdirSync(box.mclaudeHome, { recursive: true })
      writeFileSync(configPath(box.mclaudeHome), JSON.stringify({ version: 1, instances }))
    }
    write([{ name: 'work', configDir: '~/.claude-work' }])
    expect(loadConfig(box.mclaudeHome, { HOME: '/home/someone' }).instances[0]?.configDir).toBe(
      '/home/someone/.claude-work',
    )
    write([{ name: 'work', configDir: 'relative/folder' }])
    expect(() => loadConfig(box.mclaudeHome)).toThrow(/needs its configDir as a full path/)
  })

  test('a file edited by hand: duplicate and unusable names are refused', () => {
    mkdirSync(box.mclaudeHome, { recursive: true })
    const write = (instances: unknown[]) =>
      writeFileSync(configPath(box.mclaudeHome), JSON.stringify({ version: 1, instances }))
    write([
      { name: 'work', configDir: box.instanceA },
      { name: 'work', configDir: box.instanceB },
    ])
    expect(() => loadConfig(box.mclaudeHome)).toThrow(/two instances are named "work"/)
    write([{ name: 'bad name\u001b[2J', configDir: box.instanceA }])
    expect(() => loadConfig(box.mclaudeHome)).toThrow(/has a name that cannot be used/)
  })

  test('repairs a default that names no instance', () => {
    mkdirSync(box.mclaudeHome, { recursive: true })
    writeFileSync(
      configPath(box.mclaudeHome),
      JSON.stringify({
        version: 1,
        defaultInstance: 'gone',
        instances: [{ name: 'work', configDir: box.instanceA }],
      }),
    )
    const config = loadConfig(box.mclaudeHome)
    expect(config.defaultInstance).toBe('work')
    expect(config.instances[0]).toEqual({
      name: 'work',
      configDir: box.instanceA,
      env: {},
      passEnv: [],
      defaultFlags: [],
    })
  })
})

describe('addInstance', () => {
  test('the first instance becomes the default, and later ones do not', () => {
    let config = addInstance(
      emptyConfig(),
      { name: 'a', configDir: box.instanceA },
      box.mclaudeHome,
    )
    config = addInstance(config, { name: 'b', configDir: box.instanceB }, box.mclaudeHome)
    expect(config.defaultInstance).toBe('a')
    expect(config.instances.map((instance) => instance.name)).toEqual(['a', 'b'])
  })

  test('accepts a folder that does not exist yet', () => {
    const config = addInstance(
      emptyConfig(),
      { name: 'new', configDir: join(box.home, '.claude-new') },
      box.mclaudeHome,
    )
    expect(config.instances).toHaveLength(1)
  })

  test('refuses a second instance with the same name or the same folder', () => {
    const config = addInstance(
      emptyConfig(),
      { name: 'a', configDir: box.instanceA },
      box.mclaudeHome,
    )
    expect(() =>
      addInstance(config, { name: 'a', configDir: box.instanceB }, box.mclaudeHome),
    ).toThrow(/already exists/)
    expect(() =>
      addInstance(config, { name: 'b', configDir: box.instanceA }, box.mclaudeHome),
    ).toThrow(/already uses/)
    const link = join(box.root, 'link-to-a')
    symlinkSync(box.instanceA, link)
    expect(() => addInstance(config, { name: 'b', configDir: link }, box.mclaudeHome)).toThrow(
      /already uses/,
    )
  })

  test("refuses a folder inside mclaude's own folder, and a file", () => {
    expect(() =>
      addInstance(
        emptyConfig(),
        { name: 'a', configDir: join(box.mclaudeHome, 'x') },
        box.mclaudeHome,
      ),
    ).toThrow(/survives an uninstall/)
    const file = join(box.root, 'a-file')
    writeFileSync(file, '')
    expect(() =>
      addInstance(emptyConfig(), { name: 'a', configDir: file }, box.mclaudeHome),
    ).toThrow(/needs a folder/)
  })

  test('refuses to store a credential, and does not echo its value', () => {
    const attempt = () =>
      addInstance(
        emptyConfig(),
        { name: 'a', configDir: box.instanceA, env: { ANTHROPIC_API_KEY: 'sk-ant-secret-value' } },
        box.mclaudeHome,
      )
    expect(attempt).toThrow(/never stores one/)
    expect(attempt).toThrow(/--pass-env ANTHROPIC_API_KEY/)
    try {
      attempt()
    } catch (error) {
      expect((error as Error).message).not.toContain('sk-ant-secret-value')
    }
  })

  test('refuses a credential inside a default flag', () => {
    const attempt = () =>
      addInstance(
        emptyConfig(),
        {
          name: 'a',
          configDir: box.instanceA,
          defaultFlags: ['--settings', '{"env":{"ANTHROPIC_API_KEY":"abc-not-real"}}'],
        },
        box.mclaudeHome,
      )
    expect(attempt).toThrow(/default flags looks like it holds a credential/)
    try {
      attempt()
    } catch (error) {
      expect((error as Error).message).not.toContain('abc-not-real')
    }
  })

  test('a pasted key in place of a variable name is not repeated', () => {
    const attempt = () =>
      addInstance(
        emptyConfig(),
        { name: 'a', configDir: box.instanceA, passEnv: ['sk-ant-api03-pasted'] },
        box.mclaudeHome,
      )
    expect(attempt).toThrow(/That is a value, not a variable name/)
  })

  test('sees through a link to a folder that does not exist yet', () => {
    // A link to mclaude's own folder, with a new folder below it.
    mkdirSync(box.mclaudeHome, { recursive: true })
    const toHome = join(box.root, 'link-to-mclaude')
    symlinkSync(box.mclaudeHome, toHome)
    expect(() =>
      addInstance(emptyConfig(), { name: 'a', configDir: join(toHome, 'inst') }, box.mclaudeHome),
    ).toThrow(/survives an uninstall/)

    // Two spellings of one new folder.
    const real = join(box.root, 'real')
    mkdirSync(real)
    const toReal = join(box.root, 'link-to-real')
    symlinkSync(real, toReal)
    const config = addInstance(
      emptyConfig(),
      { name: 'a', configDir: join(real, 'new') },
      box.mclaudeHome,
    )
    expect(() =>
      addInstance(config, { name: 'b', configDir: join(toReal, 'new') }, box.mclaudeHome),
    ).toThrow(/already uses/)
  })

  test('refuses CLAUDE_CONFIG_DIR as a variable', () => {
    expect(() =>
      addInstance(
        emptyConfig(),
        { name: 'a', configDir: box.instanceA, env: { CLAUDE_CONFIG_DIR: '/x' } },
        box.mclaudeHome,
      ),
    ).toThrow(/Change the folder instead/)
  })
})

describe('looksSecret', () => {
  test('flags credential names', () => {
    for (const name of [
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_AUTH_TOKEN',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_ACCESS_KEY_ID',
      'AWS_BEARER_TOKEN_BEDROCK',
      'ANTHROPIC_FOUNDRY_API_KEY',
      'DB_PASSWORD',
      'SMTP_PASS',
      'SSH_PASSPHRASE',
      'SERVICE_APIKEY',
      'ANTHROPIC_CUSTOM_HEADERS',
      'OTEL_EXPORTER_OTLP_HEADERS',
      'OTEL_EXPORTER_OTLP_METRICS_HEADERS',
    ]) {
      expect(looksSecret(name, 'x')).toBe(true)
    }
  })

  test('flags credential-shaped values under any name', () => {
    // Made-up values. Each is put together from two parts, so that no text in this file has the
    // whole shape of a credential: a secret scanner would report it in every copy of the repository.
    const shaped = (start: string, rest: string) => start + rest
    for (const value of [
      shaped('sk-ant-', 'api03-abc'),
      shaped('AKIA', 'IOSFODNN7EXAMPLE'),
      shaped('ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789'),
      shaped('github_pat_', '11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz'),
      shaped('eyJ', 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abc'),
      shaped('AIza', 'SyA1234567890abcdefghijklmnopqrstuv'),
      shaped('xoxb-', '1234567890-abcdefghij'),
      'Authorization=Bearer abcdef123456',
      'https://user:hunter2@proxy.example:8080',
    ]) {
      expect(looksSecret('SOMETHING', value)).toBe(true)
    }
  })

  test('lets ordinary settings through', () => {
    for (const [name, value] of [
      ['CLAUDE_CODE_USE_BEDROCK', '1'],
      ['AWS_PROFILE', 'dev'],
      ['AWS_REGION', 'us-east-1'],
      ['ANTHROPIC_PROFILE', 'work'],
      ['ANTHROPIC_BASE_URL', 'https://gateway.example/v1'],
      ['HTTPS_PROXY', 'http://proxy.example:8080'],
      ['ANTHROPIC_MODEL', 'opus'],
      ['CLAUDE_CODE_MAX_OUTPUT_TOKENS', '32000'],
      ['MAX_THINKING_TOKENS', '10000'],
      ['CLAUDE_CODE_SKIP_BEDROCK_AUTH', '1'],
      ['GOOGLE_APPLICATION_CREDENTIALS', '/home/user/.config/gcloud/key-file.json'],
      ['BYPASS_CHECKS', '1'],
    ] as const) {
      expect(looksSecret(name, value)).toBe(false)
    }
  })
})

describe('flagHoldsSecret', () => {
  test('sees a credential inside a flag', () => {
    for (const flag of [
      '{"env":{"ANTHROPIC_API_KEY":"abc"}}',
      '{"mcpServers":{"x":{"headers":{"Authorization":"Basic abc"}}}}',
      '{"mcpServers":{"x":{"headers":{"X-Api":"Bearer abcdefgh1234"}}}}',
      'sk-ant-api03-in-a-flag',
      'https://user:hunter2@host/path',
    ]) {
      expect(flagHoldsSecret(flag)).toBe(true)
    }
  })

  test('lets ordinary flags through', () => {
    for (const flag of [
      '--dangerously-skip-permissions',
      '--model',
      'opus',
      '--add-dir',
      '/shared/lib',
      '{"permissions":{"allow":["Read(//srv/**)"]}}',
      '{"apiKeyHelper":"/usr/local/bin/get-key"}',
      '{"env":{"AWS_PROFILE":"dev"}}',
    ]) {
      expect(flagHoldsSecret(flag)).toBe(false)
    }
  })

  test('quoted repeats text, but not a credential', () => {
    expect(quoted('work')).toBe('"work"')
    expect(quoted('sk-ant-api03-abc')).toBe('that value')
  })
})

describe('checkInstanceName', () => {
  test('accepts short lower-case names', () => {
    for (const name of ['work', 'personal', 'claude', 'team-2', 'a_b', '2nd']) {
      expect(() => checkInstanceName(name)).not.toThrow()
    }
  })

  test("refuses odd characters, mclaude's own first words and claude commands", () => {
    for (const name of ['', 'Work', 'my work', '-x', 'a/b', 'x'.repeat(33)]) {
      expect(() => checkInstanceName(name)).toThrow(/cannot be an instance name/)
    }
    expect(() => checkInstanceName('instances')).toThrow(/a word that mclaude keeps for itself/)
    expect(() => checkInstanceName('pin')).toThrow(/a word that mclaude keeps for itself/)
    // A word that is kept without being a command is not called one.
    expect(() => checkInstanceName('setup')).toThrow(
      '"setup" is a word that mclaude keeps for itself, so it cannot be an instance name.',
    )
    expect(() => checkInstanceName('incognito')).toThrow(/a word that mclaude keeps for itself/)
    expect(() => checkInstanceName('auth')).toThrow(/claude command/)
    expect(() => checkInstanceName('update')).toThrow(/claude command/)
  })
})

describe('changeInstance, removeInstance, setDefaultInstance', () => {
  test('changes variables, shell names, flags and the folder', () => {
    const start = box.configure({
      name: 'work',
      configDir: box.instanceA,
      env: { AWS_PROFILE: 'dev', AWS_REGION: 'us-east-1' },
      passEnv: ['ANTHROPIC_API_KEY'],
      defaultFlags: ['--model', 'opus'],
    })
    const next = changeInstance(
      start,
      'work',
      {
        setEnv: { AWS_PROFILE: 'prod' },
        unsetEnv: ['AWS_REGION'],
        addPassEnv: ['ANTHROPIC_AUTH_TOKEN'],
        removePassEnv: ['ANTHROPIC_API_KEY'],
        defaultFlags: [],
        configDir: box.instanceB,
      },
      box.mclaudeHome,
    )
    expect(next.instances[0]).toEqual({
      name: 'work',
      configDir: box.instanceB,
      env: { AWS_PROFILE: 'prod' },
      passEnv: ['ANTHROPIC_AUTH_TOKEN'],
      defaultFlags: [],
    })
  })

  test('keeps the flags when none are given, and still refuses a credential', () => {
    const start = box.configure({
      name: 'work',
      configDir: box.instanceA,
      defaultFlags: ['--verbose'],
    })
    expect(changeInstance(start, 'work', {}, box.mclaudeHome).instances[0]?.defaultFlags).toEqual([
      '--verbose',
    ])
    expect(() =>
      changeInstance(start, 'work', { setEnv: { MY_TOKEN: 'abc' } }, box.mclaudeHome),
    ).toThrow(/never stores one/)
    expect(() => changeInstance(start, 'nope', {}, box.mclaudeHome)).toThrow(/No instance is named/)
  })

  test('removing the default moves the default to the next instance', () => {
    const start = box.configure(
      { name: 'a', configDir: box.instanceA },
      { name: 'b', configDir: box.instanceB },
    )
    const next = removeInstance(start, 'a')
    expect(next.instances.map((instance) => instance.name)).toEqual(['b'])
    expect(next.defaultInstance).toBe('b')
    expect(removeInstance(next, 'b').defaultInstance).toBeNull()
    expect(setDefaultInstance(start, 'b').defaultInstance).toBe('b')
    expect(() => setDefaultInstance(start, 'c')).toThrow(/No instance is named/)
  })
})

describe('nameFromFolder', () => {
  test('derives a name from a config folder', () => {
    expect(nameFromFolder('/home/user/.claude')).toBe('claude')
    expect(nameFromFolder('/home/user/.claude-work')).toBe('work')
    expect(nameFromFolder('/home/user/.claude-Team X')).toBe('team-x')
    expect(nameFromFolder('/srv/tenant-a')).toBe('tenant-a')
  })
})

describe('command words', () => {
  test('no word belongs to both mclaude and claude', () => {
    expect(OWN_COMMANDS.filter((word) => CLAUDE_SUBCOMMANDS.has(word))).toEqual([])
  })
})
