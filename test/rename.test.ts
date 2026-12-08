import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { archivePath, summaryPath } from '../src/assets/list.ts'
import { loadPins, savePins } from '../src/assets/pins.ts'
import { type Config, type Instance, loadConfig, saveConfig } from '../src/instances/config.ts'
import { joinFlags, renameInstance, splitFlags } from '../src/instances/rename.ts'
import { incognitoFolder } from '../src/launch/incognito.ts'
import { type LaunchRecord, loadLaunch, saveLaunch } from '../src/launch/launches.ts'
import {
  createSandbox,
  PROJECT_A,
  runCli,
  type Sandbox,
  SESSION_A,
  SESSION_B,
} from './helpers/sandbox.ts'

let box: Sandbox
let config: Config
beforeEach(() => {
  box = createSandbox()
  config = box.configure(
    { name: 'a', configDir: box.instanceA },
    { name: 'b', configDir: box.instanceB },
  )
})
afterEach(() => box.cleanup())

const nobody = () => false
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const launch = (id: string, more: Partial<LaunchRecord>): LaunchRecord => ({
  id,
  instance: 'a',
  incognito: false,
  pid: 4242,
  createdAt: '',
  attached: [],
  sessions: [],
  jobs: [],
  cwd: '',
  standalone: false,
  ...more,
})

describe('renaming an instance', () => {
  test('changes its name and nothing else of it, and the default follows', () => {
    const renamed = renameInstance(config, box.mclaudeHome, 'a', 'personal', nobody)
    expect(renamed.instances.map((instance) => instance.name)).toEqual(['personal', 'b'])
    const before = config.instances[0] as Instance
    expect(renamed.instances[0]).toEqual({ ...before, name: 'personal' })
    expect(renamed.defaultInstance).toBe('personal')
    // The other instance, and a default that is another instance, are left alone.
    const other = renameInstance(config, box.mclaudeHome, 'b', 'work', nobody)
    expect(other.defaultInstance).toBe('a')
    expect(other.instances[0]).toEqual(config.instances[0])
  })

  test('takes along what Metaclaude keeps under the name: pins, summaries, archive, incognito folder', () => {
    const home = box.mclaudeHome
    const now = new Date('2026-12-06T10:00:00Z')
    savePins(home, [
      {
        asset: { instance: 'a', kind: 'memory', name: 'CLAUDE.md' },
        useFor: '',
        addedAt: now.toISOString(),
      },
      {
        asset: { instance: 'b', kind: 'transcript', name: SESSION_B },
        useFor: 'the importer',
        addedAt: now.toISOString(),
      },
    ])
    write(summaryPath(home, 'a', SESSION_A), 'a summary')
    write(archivePath(home, 'a', PROJECT_A, SESSION_A), '{}\n')
    write(join(incognitoFolder(home, 'a'), '.claude.json'), '{}')
    write(summaryPath(home, 'b', SESSION_B), 'the other one')

    renameInstance(config, home, 'a', 'personal', nobody)

    expect(loadPins(home).map((pin) => `${pin.asset.instance}/${pin.asset.kind}`)).toEqual([
      'personal/memory',
      'b/transcript',
    ])
    expect(loadPins(home)[1]?.useFor).toBe('the importer')
    expect(readFileSync(summaryPath(home, 'personal', SESSION_A), 'utf8')).toBe('a summary')
    expect(existsSync(archivePath(home, 'personal', PROJECT_A, SESSION_A))).toBe(true)
    expect(existsSync(join(incognitoFolder(home, 'personal'), '.claude.json'))).toBe(true)
    for (const gone of [summaryPath(home, 'a', SESSION_A), incognitoFolder(home, 'a')]) {
      expect(existsSync(gone)).toBe(false)
    }
    // What belongs to the other instance stayed where it was.
    expect(readFileSync(summaryPath(home, 'b', SESSION_B), 'utf8')).toBe('the other one')
  })

  test('a session that is resumed later still finds what it had attached', () => {
    const home = box.mclaudeHome
    const attached = [
      { asset: { instance: 'a', kind: 'memory' as const, name: 'CLAUDE.md' }, useFor: '' },
    ]
    saveLaunch(home, launch('00000000000000a1', { instance: 'a', sessions: [SESSION_A] }))
    saveLaunch(home, launch('00000000000000b2', { instance: 'b', attached }))
    renameInstance(config, home, 'a', 'personal', nobody)
    expect(loadLaunch(home, '00000000000000a1')?.instance).toBe('personal')
    expect(loadLaunch(home, '00000000000000a1')?.sessions).toEqual([SESSION_A])
    expect(loadLaunch(home, '00000000000000b2')?.instance).toBe('b')
    expect(loadLaunch(home, '00000000000000b2')?.attached[0]?.asset.instance).toBe('personal')
  })

  test('waits for a session that is open: one of the instance, or one with something of it attached', () => {
    const home = box.mclaudeHome
    const running = (pid: number) => pid === 4242
    saveLaunch(home, launch('00000000000000a1', { instance: 'a' }))
    expect(() => renameInstance(config, home, 'a', 'personal', running)).toThrow(
      'A session of "a" is open. Rename the instance when that session has ended.',
    )
    saveLaunch(home, launch('00000000000000a1', { instance: 'a', pid: 1 }))
    saveLaunch(
      home,
      launch('00000000000000b2', {
        instance: 'b',
        attached: [{ asset: { instance: 'a', kind: 'memory', name: 'CLAUDE.md' }, useFor: '' }],
      }),
    )
    expect(() => renameInstance(config, home, 'a', 'personal', running)).toThrow(
      'A session of "b" is open with something of "a" attached.',
    )
    // Nothing was moved or changed by a refusal.
    expect(loadLaunch(home, '00000000000000a1')?.instance).toBe('a')
  })

  test('refuses a name that cannot be used, is taken, or still has files under it', () => {
    const home = box.mclaudeHome
    expect(() => renameInstance(config, home, 'a', 'b', nobody)).toThrow(
      'An instance named "b" already exists.',
    )
    expect(() => renameInstance(config, home, 'a', 'My Work', nobody)).toThrow(
      'cannot be an instance name',
    )
    expect(() => renameInstance(config, home, 'a', 'auth', nobody)).toThrow('is a claude command')
    expect(() => renameInstance(config, home, 'nope', 'x', nobody)).toThrow()
    // An instance called "old" was removed once, and its summaries are still there.
    write(summaryPath(home, 'old', SESSION_B), 'left behind')
    write(summaryPath(home, 'a', SESSION_A), 'mine')
    expect(() => renameInstance(config, home, 'a', 'old', nobody)).toThrow(
      'Metaclaude still keeps files under the name "old"',
    )
    expect(readFileSync(summaryPath(home, 'a', SESSION_A), 'utf8')).toBe('mine')
  })

  test('the same name is no change', () => {
    expect(renameInstance(config, box.mclaudeHome, 'a', 'a', nobody)).toBe(config)
  })
})

describe('mclaude instances rename', () => {
  test('renames, says so, and the instance starts under the new name', async () => {
    saveConfig(box.mclaudeHome, config)
    const result = await runCli(box, ['instances', 'rename', 'a', 'personal'])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain(
      'Instance "a" is now "personal". Its folder is the same, and so is everything in it.',
    )
    expect(result.stdout).toContain('Start it: mclaude personal')
    const after = loadConfig(box.mclaudeHome)
    expect(after.instances.map((instance) => instance.name)).toEqual(['personal', 'b'])
    expect(after.instances[0]?.configDir).toBe(box.instanceA)
    await runCli(box, ['personal', '-p', 'hello'])
    expect(box.recorded()?.env.CLAUDE_CONFIG_DIR).toBe(box.instanceA)
  })

  test('refuses what cannot be done, with the reason', async () => {
    saveConfig(box.mclaudeHome, config)
    const taken = await runCli(box, ['instances', 'rename', 'a', 'b'])
    expect(taken.code).toBe(2)
    expect(taken.stderr).toContain('An instance named "b" already exists.')
    const missing = await runCli(box, ['instances', 'rename', 'a'])
    expect(missing.code).toBe(2)
    expect(missing.stderr).toContain('instances rename <name> <new name>')
  })
})

describe('default flags typed as one line', () => {
  test('spaces separate, and quotes keep a value together', () => {
    expect(splitFlags('')).toEqual([])
    expect(splitFlags('   ')).toEqual([])
    expect(splitFlags('--model opus')).toEqual(['--model', 'opus'])
    expect(splitFlags('  --model   opus  ')).toEqual(['--model', 'opus'])
    expect(splitFlags('--append-system-prompt "be brief"')).toEqual([
      '--append-system-prompt',
      'be brief',
    ])
    expect(splitFlags(`--settings '{"a": 1}'`)).toEqual(['--settings', '{"a": 1}'])
    expect(splitFlags('--name ""')).toEqual(['--name', ''])
    expect(splitFlags('--x=a" b"c')).toEqual(['--x=a bc'])
  })

  test('nothing is expanded, and an open quote is refused', () => {
    expect(splitFlags('--add-dir $HOME/*')).toEqual(['--add-dir', '$HOME/*'])
    expect(() => splitFlags('--model "opus')).toThrow('A quote is left open')
  })

  test('a list of flags becomes a line that reads back the same', () => {
    for (const flags of [
      [],
      ['--model', 'opus'],
      ['--append-system-prompt', 'be brief'],
      ['--settings', '{"a": 1}'],
      ['--say', "it's fine"],
      ['--name', ''],
    ]) {
      const line = joinFlags(flags)
      expect(line).not.toBeNull()
      expect(splitFlags(line as string)).toEqual(flags)
    }
    // Both kinds of quote in one flag do not fit on one line.
    expect(joinFlags(['--say', `"it's"`])).toBeNull()
  })
})
