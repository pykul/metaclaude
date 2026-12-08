import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  archivePath,
  listAssets,
  listMemory,
  listSkills,
  listTranscripts,
  summaryPath,
} from '../src/assets/list.ts'
import { isPinned, loadPins, savePins, withoutPin, withPin } from '../src/assets/pins.ts'
import { findAsset, formatSize, parseAsset } from '../src/assets/resolve.ts'
import { assetId, assetKey } from '../src/assets/types.ts'
import type { Config, Instance } from '../src/instances/config.ts'
import {
  createSandbox,
  PROJECT_B,
  runCli,
  type Sandbox,
  SESSION_A,
  SESSION_B,
  SESSION_B_PRINT,
} from './helpers/sandbox.ts'

let box: Sandbox
let config: Config
let a: Instance
let b: Instance
beforeEach(() => {
  box = createSandbox()
  config = box.configure(
    { name: 'a', configDir: box.instanceA },
    { name: 'b', configDir: box.instanceB },
  )
  a = config.instances[0] as Instance
  b = config.instances[1] as Instance
})
afterEach(() => box.cleanup())

describe('finding assets', () => {
  test('memory: user instructions, rules and the memory of each project', () => {
    expect(listMemory(b).map((asset) => [assetId(asset.ref), asset.label])).toEqual([
      ['b/memory/CLAUDE.md', 'CLAUDE.md (user instructions)'],
      ['b/memory/rules/testing.md', 'rules/testing.md'],
      [`b/memory/projects/${PROJECT_B}/memory/MEMORY.md`, `MEMORY.md (memory of ${PROJECT_B})`],
    ])
    expect(listMemory(a)).toEqual([])
  })

  test('skills, with the description and the size of the whole folder', () => {
    const [skill] = listSkills(b)
    expect(assetId(skill?.ref as never)).toBe('b/skill/release-notes')
    expect(skill?.label).toBe(
      'release-notes: Writes release notes from the merged pull requests since the last tag.',
    )
    expect(skill?.path).toBe(join(box.instanceB, 'skills/release-notes'))
    expect(skill?.size).toBeGreaterThan(170)
  })

  test('a folder without a SKILL.md is not a skill', () => {
    mkdirSync(join(box.instanceB, 'skills/notes'))
    writeFileSync(join(box.instanceB, 'skills/notes/readme.md'), 'x')
    expect(listSkills(b)).toHaveLength(1)
  })

  test('transcripts, and the ones only the archive still has', () => {
    const archived = archivePath(box.mclaudeHome, 'b', PROJECT_B, SESSION_B)
    mkdirSync(dirname(archived), { recursive: true })
    const original = join(box.instanceB, 'projects', PROJECT_B, `${SESSION_B}.jsonl`)
    copyFileSync(original, archived)
    // Both exist: the instance's own is the one listed.
    expect(listTranscripts(b, box.mclaudeHome).filter((asset) => asset.archived)).toEqual([])
    rmSync(original)
    const listed = listTranscripts(b, box.mclaudeHome)
    expect(listed.map((asset) => asset.ref.name).sort()).toEqual(
      [SESSION_B, SESSION_B_PRINT].sort(),
    )
    expect(listed.find((asset) => asset.ref.name === SESSION_B)).toMatchObject({
      archived: true,
      path: archived,
    })
  })

  test("summaries live in mclaude's folder", () => {
    const path = summaryPath(box.mclaudeHome, 'b', SESSION_B)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '# Summary\n\nThe importer was fixed.\n')
    expect(listAssets(b, 'summary', box.mclaudeHome)).toMatchObject([
      {
        ref: { kind: 'summary', instance: 'b', name: SESSION_B },
        label: 'summary of 3f2a91c4',
        path,
      },
    ])
  })
})

describe('naming an item', () => {
  test('the start of a session ID names a conversation in any instance', () => {
    expect(parseAsset('3f2a', config, box.mclaudeHome).ref).toEqual({
      kind: 'transcript',
      instance: 'b',
      name: SESSION_B,
    })
    expect(assetId(parseAsset('eb4266', config, box.mclaudeHome).ref)).toBe(
      'a/conversation/eb4266cd',
    )
  })

  test('instance/kind/name names anything', () => {
    expect(parseAsset('b/skill/release-notes', config, box.mclaudeHome).ref.kind).toBe('skill')
    expect(parseAsset('b/memory/rules/testing.md', config, box.mclaudeHome).ref.name).toBe(
      'rules/testing.md',
    )
    expect(parseAsset('b/conversation/3f2a91c4', config, box.mclaudeHome).ref.name).toBe(SESSION_B)
  })

  test('a conversation is written "conversation", and "transcript" is read as the same kind', () => {
    const written = parseAsset('b/conversation/3f2a', config, box.mclaudeHome)
    // In code and in stored files the kind is named "transcript". Only the written
    // form says "conversation".
    expect(written.ref).toEqual({ kind: 'transcript', instance: 'b', name: SESSION_B })
    // The plugin sends this form, and a pin stores this kind.
    const before = parseAsset('b/transcript/3f2a91c4', config, box.mclaudeHome)
    const exact = parseAsset(`b/transcript/${SESSION_B}`, config, box.mclaudeHome)
    expect(before.ref).toEqual(written.ref)
    expect(exact.ref).toEqual(written.ref)
    // Either way it is printed the one way.
    expect(assetId(before.ref)).toBe('b/conversation/3f2a91c4')
    expect(assetKey(before.ref)).toBe(`b/transcript/${SESSION_B}`)
    // The other kinds are written as they are named.
    expect(assetId({ kind: 'summary', instance: 'b', name: SESSION_B })).toBe('b/summary/3f2a91c4')
    expect(assetId({ kind: 'skill', instance: 'b', name: 'release-notes' })).toBe(
      'b/skill/release-notes',
    )
  })

  test('what does not exist is refused with a pointer', () => {
    const attempt = (text: string) => () => parseAsset(text, config, box.mclaudeHome)
    expect(attempt('dead')).toThrow(/No session ID starts with "dead"/)
    expect(attempt('b/skill/nope')).toThrow(/has no skill named "nope"/)
    expect(attempt('c/skill/x')).toThrow(/No instance is named "c"/)
    expect(attempt('b/widget/x')).toThrow(/does not name an item of the library/)
    expect(attempt('just words')).toThrow(/as listed by: mclaude library/)
    expect(attempt('b/summary/3f2a')).toThrow(/No summary exists/)
    // Reading outside the instance through the name is not possible: only listed files match.
    expect(attempt('b/memory/../../etc/passwd')).toThrow(/has no memory named/)
  })

  test('a stored reference finds its asset again, or nothing when it is gone', () => {
    const ref = parseAsset('b/skill/release-notes', config, box.mclaudeHome).ref
    expect(findAsset(config, box.mclaudeHome, ref)?.path).toBe(
      join(box.instanceB, 'skills/release-notes'),
    )
    rmSync(join(box.instanceB, 'skills'), { recursive: true })
    expect(findAsset(config, box.mclaudeHome, ref)).toBeUndefined()
    expect(findAsset(config, box.mclaudeHome, { ...ref, instance: 'gone' })).toBeUndefined()
  })

  test('sizes read well', () => {
    expect(formatSize(45)).toBe('45 B')
    expect(formatSize(5120)).toBe('5.0 KB')
    expect(formatSize(140000)).toBe('137 KB')
    expect(formatSize(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})

describe('pins', () => {
  const skill = { kind: 'skill', instance: 'b', name: 'release-notes' } as const
  const transcript = { kind: 'transcript', instance: 'a', name: SESSION_A } as const

  test('are kept in a file of their own, and a second pin of one asset replaces what it is used for', () => {
    expect(loadPins(box.mclaudeHome)).toEqual([])
    let pins = withPin([], skill, '', new Date('2026-12-05T10:00:00Z'))
    pins = withPin(pins, transcript, '  first words ', new Date('2026-12-05T10:01:00Z'))
    pins = withPin(pins, transcript, 'second words', new Date('2026-12-05T10:02:00Z'))
    savePins(box.mclaudeHome, pins)
    expect(loadPins(box.mclaudeHome)).toEqual([
      { asset: skill, useFor: '', addedAt: '2026-12-05T10:00:00.000Z' },
      { asset: transcript, useFor: 'second words', addedAt: '2026-12-05T10:02:00.000Z' },
    ])
    expect(isPinned(pins, skill)).toBe(true)
    expect(withoutPin(pins, skill)).toHaveLength(1)
  })

  test('a damaged entry is dropped, not fatal', () => {
    mkdirSync(box.mclaudeHome, { recursive: true })
    writeFileSync(
      join(box.mclaudeHome, 'pins.json'),
      JSON.stringify({
        version: 1,
        pins: [{ asset: skill, useFor: 'ok' }, { asset: { kind: 'x' } }, 7],
      }),
    )
    expect(loadPins(box.mclaudeHome)).toEqual([{ asset: skill, useFor: 'ok', addedAt: '' }])
  })
})

describe('the commands', () => {
  test('library lists what every instance holds, each item as people write it', async () => {
    const result = await runCli(box, ['library', 'b'])
    expect(result.code).toBe(0)
    const lines = result.stdout.split('\n')
    expect(lines[0]).toMatch(/^ITEM +SIZE +CHANGED +PINNED +WHAT$/)
    expect(result.stdout).toMatch(
      /b\/conversation\/3f2a91c4 .* Nightly import job fails on empty files/,
    )
    expect(result.stdout).toMatch(/b\/conversation\/7c5dcf5d .* Reply with the single word ok\./)
    expect(result.stdout).not.toContain('transcript')
    expect(result.stdout).toMatch(/b\/skill\/release-notes .* release-notes: Writes release notes/)
    expect(result.stdout).toMatch(/b\/memory\/CLAUDE\.md .* CLAUDE\.md \(user instructions\)/)
    expect(result.stdout).toContain('Attach one in every session: mclaude pin <ITEM>')
    const onlySkills = await runCli(box, ['library', '--kind', 'skill'])
    expect(onlySkills.stdout.split('\n').filter((line) => line.includes('/'))).toHaveLength(1)
  })

  test('--kind takes conversation, and transcript as the same kind', async () => {
    const lines = async (kind: string) =>
      (await runCli(box, ['library', 'b', '--kind', kind])).stdout
        .split('\n')
        .filter((line) => line.startsWith('b/'))
    const conversations = await lines('conversation')
    expect(conversations).toHaveLength(2)
    expect(conversations.every((line) => line.startsWith('b/conversation/'))).toBe(true)
    expect(await lines('transcript')).toEqual(conversations)
    const wrong = await runCli(box, ['library', '--kind', 'widget'])
    expect(wrong.code).toBe(2)
    expect(wrong.stderr).toContain('--kind takes one of: conversation, summary, skill, memory')
  })

  test('pin, pins and unpin', async () => {
    let result = await runCli(box, ['pin', '3f2a', '--use-for', 'how the importer was fixed'])
    expect(result.stdout).toBe(
      'Pinned b/conversation/3f2a91c4: Nightly import job fails on empty files\n' +
        'Every session gets one line for it, and searches the conversation when it needs to.\n',
    )
    result = await runCli(box, ['pin', 'b/memory/CLAUDE.md'])
    expect(result.stdout).toContain('Every session gets its full text: 54 B of context.')
    result = await runCli(box, ['pin', 'b/skill/release-notes'])
    expect(result.stdout).toContain('It costs one description line until it is used.')

    result = await runCli(box, ['pins'])
    expect(result.stdout).toMatch(
      /b\/conversation\/3f2a91c4 +\d+\.\d KB +how the importer was fixed +Nightly import job fails/,
    )
    expect(result.stdout).toMatch(/b\/skill\/release-notes/)
    expect((await runCli(box, ['library', 'b'])).stdout).toMatch(/b\/memory\/CLAUDE\.md .* pinned /)

    result = await runCli(box, ['unpin', '3f2a'])
    expect(result.stdout).toBe('Unpinned b/conversation/3f2a91c4.\n')
    expect((await runCli(box, ['unpin', '3f2a'])).stderr).toContain('is not pinned')
    expect(loadPins(box.mclaudeHome).map((pin) => assetId(pin.asset))).toEqual([
      'b/memory/CLAUDE.md',
      'b/skill/release-notes',
    ])
  })

  test('pinning a memory file that links to others says that they come along', async () => {
    const memory = join(box.instanceB, 'projects', PROJECT_B, 'memory')
    writeFileSync(
      join(memory, 'MEMORY.md'),
      '- [Retries](feedback_retries.md) — three times\n- [Owner](project_owner.md) — the data team\n',
    )
    writeFileSync(join(memory, 'feedback_retries.md'), 'Retry three times.\n')
    writeFileSync(join(memory, 'project_owner.md'), 'The data team.\n')
    const index = `b/memory/projects/${PROJECT_B}/memory/MEMORY.md`
    const result = await runCli(box, ['pin', index])
    expect(result.stdout).toContain(
      'It links to 2 other memory files. A session reads one of them when it needs it.\n',
    )
    // A file that links to nothing says nothing more.
    expect((await runCli(box, ['pin', 'b/memory/CLAUDE.md'])).stdout).not.toContain('links to')
  })

  test('a pin whose asset is gone is shown as gone, and can still be removed', async () => {
    await runCli(box, ['pin', 'b/skill/release-notes'])
    rmSync(join(box.instanceB, 'skills'), { recursive: true })
    expect((await runCli(box, ['pins'])).stdout).toContain('gone: the file is no longer there')
    expect((await runCli(box, ['unpin', 'b/skill/release-notes'])).code).toBe(0)
    expect((await runCli(box, ['pins'])).stdout).toContain('Nothing is pinned.')
  })

  test('a pin is unpinned by any way its item is written: as a conversation, as a transcript, or in full', async () => {
    for (const written of [
      'b/conversation/3f2a91c4',
      'b/transcript/3f2a91c4',
      `b/transcript/${SESSION_B}`,
    ]) {
      await runCli(box, ['pin', '3f2a'])
      const result = await runCli(box, ['unpin', written])
      expect(result.stdout).toBe('Unpinned b/conversation/3f2a91c4.\n')
    }
  })

  test('a pin stored with the kind "transcript" is shown as a conversation, and works', async () => {
    // pins.json holds the kind as code names it.
    writeFileSync(
      join(box.mclaudeHome, 'pins.json'),
      JSON.stringify({
        version: 1,
        pins: [
          {
            asset: { kind: 'transcript', instance: 'b', name: SESSION_B },
            useFor: 'the importer',
            addedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      }),
    )
    const pins = await runCli(box, ['pins'])
    expect(pins.stdout).toMatch(
      /b\/conversation\/3f2a91c4 .* the importer .* Nightly import job fails/,
    )
    expect((await runCli(box, ['library', 'b'])).stdout).toMatch(
      /b\/conversation\/3f2a91c4 .* pinned /,
    )
    // And the file is left as it was: the stored kind does not change.
    expect(loadPins(box.mclaudeHome)[0]?.asset.kind).toBe('transcript')
  })

  test('says which instances a pin does not reach when one is isolated', async () => {
    await runCli(box, ['instances', 'set', 'a', '--isolated'])
    const result = await runCli(box, ['pin', 'b/skill/release-notes'])
    expect(result.stdout).toContain('It does not reach "a": that instance is isolated.')
    // A pin of the isolated instance's own stays in it.
    const own = await runCli(box, ['pin', 'eb42'])
    expect(own.stdout).toContain('It stays in "a", which is isolated.')
  })
})
