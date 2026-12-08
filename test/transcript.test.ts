import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isProjectFolderOf,
  parseEntry,
  pickWorkingDirectory,
  projectFolderName,
  readLines,
  summarizeTranscript,
} from '../src/transcript/index.ts'
import {
  FIXTURES,
  PROJECT_A,
  PROJECT_B,
  SESSION_A,
  SESSION_A_CLEARED,
  SESSION_B,
  SESSION_B_PRINT,
} from './helpers/sandbox.ts'

const transcriptA = join(FIXTURES, 'instance-a/projects', PROJECT_A, `${SESSION_A}.jsonl`)
const transcriptACleared = join(
  FIXTURES,
  'instance-a/projects',
  PROJECT_A,
  `${SESSION_A_CLEARED}.jsonl`,
)
const transcriptB = join(FIXTURES, 'instance-b/projects', PROJECT_B, `${SESSION_B}.jsonl`)
const transcriptBPrint = join(
  FIXTURES,
  'instance-b/projects',
  PROJECT_B,
  `${SESSION_B_PRINT}.jsonl`,
)

const line = (value: unknown) => JSON.stringify(value)

describe('parseEntry', () => {
  test('a typed prompt', () => {
    const entry = parseEntry(
      line({
        type: 'user',
        isSidechain: false,
        message: { role: 'user', content: 'Where is the retry logic?' },
        timestamp: '2026-12-01T10:00:00.000Z',
        cwd: '/home/user/work/proj',
        gitBranch: 'main',
        version: '2.1.337',
        sessionId: 'abc',
        uuid: 'u1',
      }),
    )
    expect(entry).toEqual({
      kind: 'user',
      role: 'prompt',
      text: 'Where is the retry logic?',
      toolResults: [],
      sidechain: false,
      timestamp: '2026-12-01T10:00:00.000Z',
      cwd: '/home/user/work/proj',
      gitBranch: 'main',
      version: '2.1.337',
      sessionId: 'abc',
      uuid: 'u1',
    })
  })

  test('tells a prompt from the other things stored as user messages', () => {
    const role = (fields: Record<string, unknown>, content: unknown) => {
      const entry = parseEntry(
        line({ type: 'user', message: { role: 'user', content }, ...fields }),
      )
      return entry?.kind === 'user' ? entry.role : null
    }
    expect(role({}, [{ type: 'text', text: 'blocks are a prompt too' }])).toBe('prompt')
    expect(role({ isCompactSummary: true }, 'This session is being continued...')).toBe('summary')
    expect(role({ isMeta: true }, '<system-reminder>named</system-reminder>')).toBe('meta')
    expect(role({}, '<command-name>/clear</command-name>')).toBe('command')
    expect(role({}, '<local-command-stdout>done</local-command-stdout>')).toBe('command')
    expect(role({}, [{ type: 'tool_result', tool_use_id: 't', content: 'out' }])).toBe(
      'tool-result',
    )
    expect(role({}, '<div> is my favourite tag')).toBe('prompt')
    // A picture with no words is still something the user sent.
    expect(role({}, [{ type: 'image', source: { type: 'base64', data: 'AAAA' } }])).toBe('prompt')
    expect(
      role({}, [
        { type: 'text', text: 'see' },
        { type: 'tool_result', content: 'x' },
      ]),
    ).toBe('tool-result')
  })

  test('an assistant message keeps its text and drops thinking and tool calls', () => {
    const entry = parseEntry(
      line({
        type: 'assistant',
        message: {
          model: 'claude-haiku-5-5',
          content: [
            { type: 'thinking', thinking: 'hidden' },
            { type: 'text', text: 'First.' },
            { type: 'tool_use', id: 't', name: 'Read', input: {} },
            { type: 'text', text: 'Second.' },
          ],
        },
      }),
    )
    expect(entry).toMatchObject({
      kind: 'assistant',
      text: 'First.\nSecond.',
      model: 'claude-haiku-5-5',
    })
  })

  test('titles and compaction', () => {
    expect(parseEntry(line({ type: 'custom-title', customTitle: 'my name' }))).toMatchObject({
      kind: 'title',
      source: 'user',
      title: 'my name',
    })
    expect(parseEntry(line({ type: 'ai-title', aiTitle: 'made up' }))).toMatchObject({
      kind: 'title',
      source: 'generated',
      title: 'made up',
    })
    expect(
      parseEntry(
        line({
          type: 'system',
          subtype: 'compact_boundary',
          compactMetadata: { trigger: 'manual' },
        }),
      ),
    ).toMatchObject({ kind: 'compact-boundary', trigger: 'manual' })
  })

  test('anything else is "other", whether known today or not', () => {
    expect(parseEntry(line({ type: 'cost-state', totalCostUSD: 1 }))).toMatchObject({
      kind: 'other',
      type: 'cost-state',
    })
    expect(parseEntry(line({ type: 'system', subtype: 'turn_duration' }))).toMatchObject({
      kind: 'other',
      type: 'system',
      subtype: 'turn_duration',
    })
    expect(parseEntry(line({ type: 'invented-in-2027', deep: { er: [1] } }))).toMatchObject({
      kind: 'other',
      type: 'invented-in-2027',
    })
    // A title entry without its text is not a title.
    expect(parseEntry(line({ type: 'custom-title' }))).toMatchObject({ kind: 'other' })
  })

  test('never throws: bad input gives null or an entry with empty text', () => {
    for (const bad of ['', '   ', 'not json', '{"type":', '[1,2]', '"text"', '42', 'null', '{}']) {
      expect(parseEntry(bad)).toBeNull()
    }
    expect(parseEntry(line({ type: 5 }))).toBeNull()
    expect(parseEntry(line({ type: 'user' }))).toMatchObject({ kind: 'user', text: '' })
    expect(parseEntry(line({ type: 'user', message: 'oops' }))).toMatchObject({
      kind: 'user',
      text: '',
    })
    expect(
      parseEntry(line({ type: 'assistant', message: { content: [null, 3, {}] } })),
    ).toMatchObject({
      kind: 'assistant',
      text: '',
    })
  })

  test('every line of every fixture parses to an entry or null', () => {
    for (const path of [transcriptA, transcriptACleared, transcriptB, transcriptBPrint]) {
      for (const text of readFileSync(path, 'utf8').split('\n')) {
        expect(() => parseEntry(text)).not.toThrow()
      }
    }
  })
})

describe('summarizeTranscript', () => {
  test('a recorded v2.1.337 session: renamed, compacted, resumed', async () => {
    const summary = await summarizeTranscript(transcriptA)
    expect(summary).toMatchObject({
      sessionId: SESSION_A,
      customTitle: 'fixture-renamed',
      generatedTitle: 'Mcprobe passphrase and staged codeword',
      label: 'fixture-renamed',
      cwd: '/home/user/work/proj-a',
      cwds: ['/home/user/work/proj-a'],
      gitBranch: 'first-draft',
      claudeVersion: '2.1.337',
      prompts: 2,
      compactions: 1,
      unreadable: 0,
    })
    expect(summary.firstPrompt).toStartWith('From your context only, no tools')
    expect(summary.createdAt).toBe('2026-12-05T11:02:26.328Z')
    expect(summary.lastActiveAt).toStartWith('2026-12-05T11:05:1')
    expect(summary.entries).toBe(126)
  })

  test('the session /clear started: no conversation, and the name it inherited', async () => {
    const summary = await summarizeTranscript(transcriptACleared)
    expect(summary).toMatchObject({
      sessionId: SESSION_A_CLEARED,
      label: 'fixture-renamed',
      prompts: 0,
      compactions: 0,
      cwd: '/home/user/work/proj-a',
    })
    expect(summary.firstPrompt).toBeUndefined()
  })

  test('the newest title wins, and odd lines are counted and skipped', async () => {
    const summary = await summarizeTranscript(transcriptB)
    expect(summary).toMatchObject({
      sessionId: SESSION_B,
      generatedTitle: 'Nightly import job fails on empty files',
      label: 'Nightly import job fails on empty files',
      firstPrompt: 'Why does the nightly import job fail on empty files?',
      // Two folders are recorded. The one the transcript is stored under is the session's own.
      cwds: ['/home/user/work/proj-b', '/home/user/work/proj-b/tests'],
      cwd: '/home/user/work/proj-b',
      // The subagent's message and the tool result are not prompts.
      prompts: 2,
      createdAt: '2026-11-20T09:00:00.000Z',
      lastActiveAt: '2026-11-20T09:05:00.000Z',
      // "this line is not JSON", an array, and an object with no type.
      unreadable: 3,
    })
    expect(summary.customTitle).toBeUndefined()
  })

  test('a session without any title is labelled by its first prompt', async () => {
    const summary = await summarizeTranscript(transcriptBPrint)
    expect(summary.label).toBe('Reply with the single word ok.')
    expect(summary.prompts).toBe(1)
  })

  test('a first prompt without text does not hide the next one, and names are kept to one line', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mclaude-summary-'))
    const path = join(folder, '11111111-0000-4000-8000-000000000000.jsonl')
    const user = (content: unknown) => line({ type: 'user', message: { role: 'user', content } })
    writeFileSync(
      path,
      [
        user([{ type: 'image', source: { type: 'base64', data: 'AAAA' } }]),
        user(''),
        user('What does this\nscreenshot show?'),
        line({ type: 'ai-title', aiTitle: 'Screenshot\u001b]0;evil\u0007\nquestion' }),
      ].join('\n'),
    )
    const summary = await summarizeTranscript(path)
    expect(summary.prompts).toBe(3)
    expect(summary.firstPrompt).toBe('What does this screenshot show?')
    expect(summary.generatedTitle).not.toContain('\n')
    expect(summary.label).toStartWith('Screenshot')
    rmSync(folder, { recursive: true })
  })

  test('an empty file gives an empty summary', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mclaude-empty-'))
    const path = join(folder, '00000000-0000-4000-8000-000000000000.jsonl')
    writeFileSync(path, '')
    const summary = await summarizeTranscript(path)
    expect(summary).toMatchObject({ label: '', prompts: 0, entries: 0, cwds: [] })
    expect(summary.cwd).toBeUndefined()
    rmSync(folder, { recursive: true })
  })
})

describe('readLines', () => {
  test('handles a missing last newline, long lines and characters split across chunks', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mclaude-lines-'))
    const path = join(folder, 'lines.txt')
    const long = 'é'.repeat(1_500_000)
    writeFileSync(path, `first\n${long}\n\nlast without newline`)
    const lines: string[] = []
    for await (const text of readLines(path)) lines.push(text)
    expect(lines.length).toBe(4)
    expect(lines[0]).toBe('first')
    expect(lines[1]).toBe(long)
    expect(lines[2]).toBe('')
    expect(lines[3]).toBe('last without newline')
    rmSync(folder, { recursive: true })
  })
})

describe('readLines with a limit', () => {
  test('a line over the limit is cut, and the lines after it are whole', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mclaude-lines-'))
    const path = join(folder, 'lines.txt')
    writeFileSync(path, `${'a'.repeat(50)}\nshort\n${'b'.repeat(25)}`)
    const lines: string[] = []
    for await (const text of readLines(path, 20)) lines.push(text)
    expect(lines).toEqual(['a'.repeat(20), 'short', 'b'.repeat(20)])
    rmSync(folder, { recursive: true })
  })

  test('a cut line counts as unreadable, not as an entry', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mclaude-lines-'))
    const path = join(folder, '22222222-0000-4000-8000-000000000000.jsonl')
    writeFileSync(path, `${line({ type: 'user', message: { content: 'x'.repeat(100) } })}\n`)
    let entries = 0
    for await (const text of readLines(path, 40)) if (parseEntry(text)) entries++
    expect(entries).toBe(0)
    rmSync(folder, { recursive: true })
  })

  test('one very long line is read in a time that grows with its size, not faster', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mclaude-lines-'))
    const path = join(folder, 'long.txt')
    writeFileSync(path, 'x'.repeat(48 * 1024 * 1024))
    const started = performance.now()
    let length = 0
    for await (const text of readLines(path)) length += text.length
    expect(length).toBe(48 * 1024 * 1024)
    expect(performance.now() - started).toBeLessThan(3000)
    rmSync(folder, { recursive: true })
  })
})

describe('project folders', () => {
  test('the name replaces every character that is not a letter or digit', () => {
    expect(projectFolderName('/home/user/work/proj-a')).toBe(PROJECT_A)
    expect(projectFolderName('/Users/me/My Project.v2')).toBe('-Users-me-My-Project-v2')
  })

  test('a long path matches by its first 200 characters', () => {
    const long = `/home/user/${'deep/'.repeat(60)}end`
    const folder = `${projectFolderName(long).slice(0, 200)}-1a2b3c`
    expect(isProjectFolderOf(long, folder)).toBe(true)
    expect(isProjectFolderOf('/home/user/other', folder)).toBe(false)
  })

  test('picks the folder the transcript is stored under, else the first recorded', () => {
    expect(pickWorkingDirectory(['/x/y/sub', '/x/y'], '-x-y')).toBe('/x/y')
    expect(pickWorkingDirectory(['/x/y/sub', '/x/z'], 'custom-name')).toBe('/x/y/sub')
    expect(pickWorkingDirectory([], '-x-y')).toBeUndefined()
  })
})
