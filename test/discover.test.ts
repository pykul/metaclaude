import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Instance } from '../src/instances/config.ts'
import { discoverInstances, nameFromFolder } from '../src/instances/discover.ts'

let home: string
let env: { HOME: string }
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mclaude-home-'))
  env = { HOME: home }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

/** Makes a folder under the test home, optionally with the files Claude Code leaves in one. */
function folder(name: string, ...marks: string[]) {
  mkdirSync(join(home, name), { recursive: true })
  for (const mark of marks) writeFileSync(join(home, name, mark), '{}')
}

const found = (known: Instance[] = []) => discoverInstances(env, known)

describe('folders', () => {
  test('finds the default folder and its siblings that Claude Code has used', () => {
    folder('.claude')
    folder('.claude-work', '.claude.json')
    folder('.claude-team', '.credentials.json')
    mkdirSync(join(home, '.claude-proj', 'projects'), { recursive: true })
    expect(found().map((candidate) => [candidate.name, candidate.source])).toEqual([
      ['claude', 'the default folder'],
      ['proj', 'a folder in your home'],
      ['team', 'a folder in your home'],
      ['work', 'a folder in your home'],
    ])
  })

  test('leaves alone a folder that only shares the name prefix', () => {
    // Other tools keep data in folders such as ~/.claude-mem.
    folder('.claude-mem', 'settings.json')
    folder('.claude-empty')
    writeFileSync(join(home, '.claude-file'), '')
    writeFileSync(join(home, '.claude.json'), '{}')
    expect(found()).toEqual([])
  })

  test('leaves out folders that are instances already, and names that are taken', () => {
    folder('.claude')
    folder('.claude-work', '.claude.json')
    const known: Instance[] = [
      { name: 'work', configDir: join(home, '.claude'), env: {}, passEnv: [], defaultFlags: [] },
    ]
    expect(found(known).map((candidate) => [candidate.name, candidate.configDir])).toEqual([
      ['work-2', join(home, '.claude-work')],
    ])
  })
})

describe('shell profiles', () => {
  test('an alias gives the name, the variables and the flags', () => {
    writeFileSync(
      join(home, '.zshrc'),
      [
        "alias claude-work='CLAUDE_CONFIG_DIR=~/.claude-work claude --dangerously-skip-permissions'",
        'alias cb="CLAUDE_CODE_USE_BEDROCK=1 AWS_PROFILE=dev CLAUDE_CONFIG_DIR=$HOME/.claude-bedrock claude --model opus"',
      ].join('\n'),
    )
    expect(found()).toEqual([
      {
        name: 'cb',
        configDir: join(home, '.claude-bedrock'),
        source: 'alias cb in ~/.zshrc',
        env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'dev' },
        passEnv: [],
        defaultFlags: ['--model', 'opus'],
        inlineSecrets: [],
      },
      {
        name: 'work',
        configDir: join(home, '.claude-work'),
        source: 'alias claude-work in ~/.zshrc',
        env: {},
        passEnv: [],
        defaultFlags: ['--dangerously-skip-permissions'],
        inlineSecrets: [],
      },
    ])
  })

  test('a credential written in an alias is never kept, only its name', () => {
    writeFileSync(
      join(home, '.bashrc'),
      "alias ck='ANTHROPIC_API_KEY=sk-ant-api03-not-real CLAUDE_CONFIG_DIR=~/.claude-keyed claude'\n",
    )
    const [candidate] = found()
    expect(candidate).toMatchObject({
      name: 'ck',
      env: {},
      passEnv: ['ANTHROPIC_API_KEY'],
      inlineSecrets: ['ANTHROPIC_API_KEY'],
    })
    expect(JSON.stringify(candidate)).not.toContain('sk-ant')
  })

  test('a value only the shell can work out becomes a name to take from the shell', () => {
    writeFileSync(
      join(home, '.zshrc'),
      'alias cx="ANTHROPIC_BASE_URL=$GATEWAY_URL CLAUDE_CONFIG_DIR=~/.claude-x claude"\n',
    )
    expect(found()[0]).toMatchObject({
      env: {},
      passEnv: ['ANTHROPIC_BASE_URL'],
      inlineSecrets: [],
    })
  })

  test('reads exports, functions and fish, and skips comments and unknown variables', () => {
    writeFileSync(join(home, '.profile'), 'export CLAUDE_CONFIG_DIR="$HOME/.claude-exported"\n')
    writeFileSync(
      join(home, '.bash_aliases'),
      [
        "# alias off='CLAUDE_CONFIG_DIR=~/.claude-commented claude'",
        'cteam() { CLAUDE_CONFIG_DIR=~/.claude-team claude "$@"; }',
        'alias cv="CLAUDE_CONFIG_DIR=$SOMEWHERE/x claude"',
      ].join('\n'),
    )
    mkdirSync(join(home, '.config/fish'), { recursive: true })
    writeFileSync(
      join(home, '.config/fish/config.fish'),
      'set -gx CLAUDE_CONFIG_DIR ~/.claude-fish\n',
    )
    expect(found().map((candidate) => [candidate.name, candidate.source])).toEqual([
      ['exported', '~/.profile'],
      ['fish', '~/.config/fish/config.fish'],
      ['cteam', 'alias cteam in ~/.bash_aliases'],
    ])
  })

  test('flags that are more than plain words are not guessed at', () => {
    writeFileSync(
      join(home, '.zshrc'),
      [
        `alias c1='CLAUDE_CONFIG_DIR=~/.claude-1 claude --append-system-prompt "be brief"'`,
        `alias c2='CLAUDE_CONFIG_DIR=~/.claude-2 claude --model $MODEL'`,
        `alias c3='CLAUDE_CONFIG_DIR=~/.claude-3 claude'`,
      ].join('\n'),
    )
    expect(found().map((candidate) => candidate.defaultFlags)).toEqual([[], [], []])
  })

  test('an alias and a folder for the same place give one candidate, with the alias details', () => {
    folder('.claude-work', '.claude.json')
    writeFileSync(join(home, '.zshrc'), "alias w='CLAUDE_CONFIG_DIR=~/.claude-work claude'\n")
    expect(found().map((candidate) => [candidate.name, candidate.source])).toEqual([
      ['w', 'alias w in ~/.zshrc'],
    ])
  })
})

describe('settings', () => {
  test('a config folder named in the default settings file is found', () => {
    folder('.claude')
    writeFileSync(
      join(home, '.claude/settings.json'),
      JSON.stringify({ env: { CLAUDE_CONFIG_DIR: '/srv/shared-claude' } }),
    )
    expect(found().map((candidate) => candidate.configDir)).toEqual([
      join(home, '.claude'),
      '/srv/shared-claude',
    ])
  })
})

describe('names', () => {
  test('come from the folder, and are made usable', () => {
    expect(nameFromFolder('/home/user/.claude')).toBe('claude')
    expect(nameFromFolder('/home/user/.claude-work')).toBe('work')
    expect(nameFromFolder('/home/user/.claude-Team X')).toBe('team-x')
    expect(nameFromFolder('/srv/tenant-a')).toBe('tenant-a')
  })

  test('a name that is a command word is replaced', () => {
    folder('.claude-auth', '.claude.json')
    folder('.claude-pin', '.claude.json')
    expect(found().map((candidate) => candidate.name)).toEqual(['instance', 'instance-2'])
  })
})
