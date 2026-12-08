// The benchmark's own parts, checked without a model request: the library it
// builds, how it reads a run, and that the benchmark's page and the README
// show what was measured.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONVERSATIONS, EXCHANGES, transcriptOf, writeLibrary } from '../scripts/bench/library.ts'
import {
  END,
  PAGE,
  README,
  RESULTS,
  render,
  START,
  SUMMARY_END,
  SUMMARY_START,
  summary,
  withSection,
} from '../scripts/bench/report.ts'
import { type Case, type Report, type Result, readRun, SOURCE } from '../scripts/bench/run.ts'
import { listAssets } from '../src/assets/list.ts'
import { addInstance, emptyConfig } from '../src/instances/config.ts'
import { parseEntry, summarizeTranscript } from '../src/transcript/index.ts'

let folder = ''
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true })
  folder = ''
})

describe('the library', () => {
  test('is the same on every run, and mclaude reads it as an instance', async () => {
    folder = mkdtempSync(join(tmpdir(), 'mclaude-bench-'))
    writeLibrary(folder)
    // Made as the benchmark makes it, so a name that an instance may not have, such as the
    // name of a command, fails here and not when the benchmark is run.
    const config = addInstance(
      emptyConfig(),
      { name: SOURCE, configDir: folder, env: {}, passEnv: [], defaultFlags: [] },
      // Metaclaude's own folder, which is another one than the instance's.
      `${folder}-own`,
    )
    const instance = config.instances[0] as (typeof config.instances)[number]
    expect(instance.name).toBe('shared')
    expect(listAssets(instance, 'transcript', folder)).toHaveLength(CONVERSATIONS.length)
    expect(listAssets(instance, 'skill', folder).map((asset) => asset.ref.name)).toEqual([
      'incident-note',
    ])
    expect(listAssets(instance, 'memory', folder).map((asset) => asset.ref.name)).toEqual([
      'CLAUDE.md',
    ])

    const first = CONVERSATIONS[0] as (typeof CONVERSATIONS)[number]
    const path = join(
      folder,
      'projects',
      `-home-user-work-${first.project}`,
      `${first.sessionId}.jsonl`,
    )
    expect(readFileSync(path, 'utf8')).toBe(transcriptOf(first))
    const summary = await summarizeTranscript(path)
    expect(summary).toMatchObject({ label: first.title, prompts: EXCHANGES, unreadable: 0 })
  })

  test('each conversation holds a decision that changed, the later one last, and a name that gives nothing away', () => {
    for (const conversation of CONVERSATIONS) {
      const text = transcriptOf(conversation)
      const early = text.indexOf(JSON.stringify(conversation.early[1]))
      const late = text.indexOf(JSON.stringify(conversation.late[1]))
      expect(early).toBeGreaterThan(0)
      expect(late).toBeGreaterThan(early)
      // The answer that counts as right is what was decided last, not the first idea.
      expect(conversation.expect.every((pattern) => pattern.test(conversation.late[1]))).toBe(true)
      expect(conversation.expect.every((pattern) => pattern.test(conversation.early[1]))).toBe(
        false,
      )
      // Neither the name nor anything else that is said answers the question.
      const said = text
        .split('\n')
        .map((line) => parseEntry(line))
        .flatMap((entry) =>
          entry?.kind === 'user' || entry?.kind === 'assistant' ? [entry.text] : [],
        )
        .filter((line) => line !== conversation.late[1])
      expect(said).toHaveLength(EXCHANGES * 2 - 1)
      expect(conversation.expect.every((pattern) => pattern.test(conversation.title))).toBe(false)
      expect(conversation.expect.every((pattern) => pattern.test(said.join('\n')))).toBe(false)
    }
  })
})

describe('reading a run', () => {
  const ci = CONVERSATIONS[0] as (typeof CONVERSATIONS)[number]
  const asked: Case = {
    id: 'x',
    group: 'answers',
    what: 'x',
    pins: [],
    prompt: ci.question,
    expect: ci.expect,
  }
  const event = (value: unknown) => JSON.stringify(value)
  const output = [
    event({ type: 'system', subtype: 'init' }),
    event({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        usage: {
          input_tokens: 10,
          cache_creation_input_tokens: 200,
          cache_read_input_tokens: 21000,
        },
        content: [
          {
            type: 'tool_use',
            name: 'Agent',
            input: {
              subagent_type: 'mclaude:conversation-search',
              prompt: `Look in /run/x/conversations/library-${ci.sessionId}.md`,
            },
          },
        ],
      },
    }),
    // What the search agent does is not the session's own.
    event({
      type: 'assistant',
      parent_tool_use_id: 'toolu_1',
      message: {
        usage: { input_tokens: 9000 },
        content: [{ type: 'tool_use', name: 'Grep', input: {} }],
      },
    }),
    'not a line of JSON',
    event({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        usage: { input_tokens: 12, cache_read_input_tokens: 23000 },
        content: [{ type: 'text', text: 'done' }],
      },
    }),
    event({
      type: 'result',
      result:
        'We settled on 7 attempts with a base delay of 250 ms. The earlier three attempts were dropped.',
      total_cost_usd: 0.0036,
      modelUsage: {
        haiku: {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadInputTokens: 60000,
          cacheCreationInputTokens: 850,
        },
      },
    }),
  ].join('\n')

  test('takes the answer, what the session called, which conversation it searched, and the tokens', () => {
    expect(readRun(output, asked)).toEqual({
      id: 'x',
      group: 'answers',
      what: 'x',
      // Right, although it also says what was dropped.
      ok: true,
      answer:
        'We settled on 7 attempts with a base delay of 250 ms. The earlier three attempts were dropped.',
      searched: ['ci'],
      tools: ['Agent'],
      context: 21210,
      contextAfter: 23012,
      tokens: 61000,
      usd: 0.0036,
    })
  })

  test('an answer with the first idea alone is wrong, and no output is no answer', () => {
    const wrong = output.replace(
      '7 attempts with a base delay of 250 ms',
      'three attempts with one hundred milliseconds',
    )
    expect(readRun(wrong, asked).ok).toBe(false)
    expect(readRun('', asked)).toMatchObject({ ok: false, answer: '', tools: [], tokens: 0 })
  })
})

describe('the report', () => {
  const report = JSON.parse(readFileSync(RESULTS, 'utf8')) as Report

  test("the benchmark's page is what the results say", () => {
    const page = readFileSync(PAGE, 'utf8')
    // Out of date? Run: bun run bench:report -- --write
    expect(page).toBe(withSection(page, render(report)))
    expect(page.indexOf(START)).toBeLessThan(page.indexOf(END))
  })

  test('the few lines in the README are worked out from the same results', () => {
    const readme = readFileSync(README, 'utf8')
    // Out of date? Run: bun run bench:report -- --write
    expect(readme).toBe(withSection(readme, summary(report), SUMMARY_START, SUMMARY_END))
    // The README keeps the tables on their own page.
    expect(readme).not.toContain(START)
    expect(readme).toContain('(docs/benchmark.md)')
  })

  test('the summary rounds what a conversation costs, and gives the span of what was searched', () => {
    const text = summary(report)
    expect(text).toMatch(/costs a session about [\d,]+0 tokens/)
    expect(text).toMatch(/\d+ of \d+ questions/)
    expect(text).toMatch(/searched \d\.\d( to \d\.\d)? of six attached conversations/)
    expect(text.split('\n')).toHaveLength(5)
  })

  test('the gathered results hold, for each model, every case as often as it was asked', () => {
    expect(report.runs.length).toBeGreaterThanOrEqual(1)
    for (const run of report.runs) {
      const times = new Map<string, number>()
      for (const result of run.results) times.set(result.id, (times.get(result.id) ?? 0) + 1)
      expect(times.size).toBeGreaterThanOrEqual(19)
      for (const [id, asked] of times) {
        // What a session starts with is measured once. A question is asked `repeat` times.
        expect(asked).toBe(id.startsWith('context-') ? 1 : run.repeat)
      }
      for (const result of run.results) {
        expect(result.context).toBeGreaterThan(0)
        expect(result.tokens).toBeGreaterThanOrEqual(result.context)
      }
    }
    // No key and no path of a real machine is in what is published.
    const text = JSON.stringify(report)
    expect(text).not.toMatch(/sk-ant-|\/home\/(?!user)|\/Users\//)
  })

  test('says only what the numbers say: a made-up run gives its own sentences', () => {
    const session = (id: string, more: Partial<Result> = {}): Result => ({
      id,
      run: 1,
      group: id.startsWith('context-')
        ? 'context'
        : id.startsWith('usefor-')
          ? 'use-for'
          : 'answers',
      what: id,
      attached: 0,
      ok: true,
      answer: '',
      searched: [],
      tools: [],
      context: 1000,
      contextAfter: 1000,
      tokens: 1000,
      usd: 0.001,
      seconds: 2,
      ...more,
    })
    const made: Report = {
      claudeCode: '9.9.9 (Claude Code)',
      ranAt: '2030-01-01',
      conversation: { exchanges: 5, pastedCharacters: 100 },
      runs: [
        {
          model: 'tiny',
          repeat: 1,
          usd: 0.5,
          results: [
            session('context-plain', { context: 900 }),
            session('context-nothing'),
            session('context-memory', { context: 1100 }),
            session('context-skill', { context: 1010 }),
            session('context-conversation', { context: 1200 }),
            session('context-six', { context: 1700 }),
            session('context-pasted', { context: 9000 }),
            session('answer-attached', { contextAfter: 1500, tools: ['Agent'], usd: 0.003 }),
            session('answer-pasted', { ok: false }),
            session('answer-memory'),
            session('answer-skill', { tools: ['Skill'] }),
            ...['ci', 'billing', 'auth'].flatMap((key) => [
              session(`usefor-${key}-with`, { searched: [key], usd: 0.002, seconds: 10 }),
              session(`usefor-${key}-without`, {
                searched: ['ci', 'billing', 'auth'],
                usd: 0.006,
                seconds: 30,
              }),
            ]),
            session('usefor-unrelated-with'),
            session('usefor-unrelated-without', { searched: ['ci'] }),
          ],
        },
      ],
    }
    const text = render(made)
    expect(text).toContain('with Claude Code 9.9.9, on `tiny`. Each question was asked once')
    expect(text).toContain('19 sessions, 11 of 12 questions answered correctly, $0.50 in all')
    expect(text).toContain('| Claude Code alone, without Metaclaude | 900 |')
    expect(text).toContain('| Metaclaude, nothing attached | +100 |')
    expect(text).toContain('| **one conversation attached** | **+200** |')
    expect(text).toContain('each further conversation adds about 100 tokens')
    expect(text).toContain('| The same, with the conversation pasted in whole | 0 of 1 | $0.0010 |')
    expect(text).toContain("The session's own context grew by 500 tokens on average.")
    expect(text).toContain(
      'One lookup cost 3.0 times on `tiny` what the same answer cost with the conversation pasted.',
    )
    expect(text).toContain(
      'The question about the memory file was answered without a single tool call',
    )
    expect(text).toContain('| `tiny` | with | 3 of 3 | 1.0 | $0.0020 | 10 s |')
    expect(text).toContain('|  | without | 3 of 3 | 3.0 | $0.0060 | 30 s |')
    expect(text).toContain('searched the one right conversation and no other in 3 of 3 sessions')
    expect(text).toContain(
      'searched 3.0 of the six on average, at 3.0 times the cost and 3.0 times the wait',
    )
    expect(text).toContain('started a search in 1 of 2 sessions')
  })

  test('a file without the two marks is refused', () => {
    expect(() => withSection('no marks here', 'x')).toThrow('The file needs')
    expect(() => withSection('no marks here', 'x', SUMMARY_START, SUMMARY_END)).toThrow(
      SUMMARY_START,
    )
  })
})
