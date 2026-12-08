// The recording at the top of the README, `docs/demo.gif`, and the script
// that makes it. Making it takes a real session, so these tests hold what
// can be held without one: that only waiting time is shortened, that the
// search for what must not be shown finds it, that the made-up world is what
// the recording needs, and that the file in the repository is within its
// limits.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  type Cast,
  duration,
  leaks,
  markerCount,
  outputOf,
  parseCast,
  readable,
  shorten,
  writeCast,
} from '../scripts/demo/cast.ts'
import { FONT_SIZE, PIXELS, SHOWN_WIDTH, SIZE } from '../scripts/demo/frame.ts'
import { THEME } from '../scripts/demo/run.ts'
import {
  conversations,
  forgetSessions,
  LONG,
  lastFrameHolds,
  longConversation,
  PINNED,
  QUESTION,
  SEARCH,
  writeWorld,
} from '../scripts/demo/world.ts'
import { BACKGROUND, TEXT } from '../scripts/screenshots.ts'
import { loadPins } from '../src/assets/pins.ts'
import { loadConfig } from '../src/instances/config.ts'
import { summarizeTranscript } from '../src/transcript/index.ts'

const ROOT = resolve(import.meta.dir, '..')

/** A recording with five markers, as a take has them: seconds between events, then what each is. */
const recorded = (): Cast => ({
  header: { version: 3, term: { cols: 90, rows: 26 }, command: 'mclaude' },
  events: [
    [0.4, 'o', 'the first screen, drawn in two steps: '],
    [0.6, 'o', 'done'],
    [0.1, 'm', ''], // 0: the first screen is up
    [1.5, 'o', ' library'],
    [0.5, 'm', ''], // 1: Enter on the instance
    [4, 'o', ' starting'],
    [2, 'o', ' ready'],
    [0, 'm', ''], // 2: the session is ready
    [1.5, 'o', ' question'],
    [0.5, 'm', ''], // 3: Enter on the question
    [6, 'o', ' searching'],
    [10, 'o', ' still searching'],
    [4, 'o', ' the answer'],
    [0, 'm', ''], // 4: the answer is complete
    [1, 'o', ' /cost and what came after'],
  ],
})

describe('a recording as it is shown', () => {
  const waits = [
    { from: 1, atMost: 1.5 },
    { from: 3, atMost: 2 },
  ]
  const shown = shorten(recorded(), waits)

  test('starts with the first screen already up, and ends with the answer', () => {
    // What came before the first marker is there at once.
    expect(shown.events.slice(0, 2)).toEqual([
      [0, 'o', 'the first screen, drawn in two steps: '],
      [0, 'o', 'done'],
    ])
    // What came after the last marker is not part of it.
    expect(outputOf(shown)).toEndWith(' the answer')
    expect(outputOf(shown)).not.toContain('/cost')
  })

  test('keeps every event of what it shows, as it was: only the time between them changes', () => {
    const before = recorded()
      .events.filter(([, code]) => code === 'o')
      .map(([, , data]) => data)
    expect(shown.events.map(([, , data]) => data)).toEqual(before.slice(0, -1))
    expect(markerCount(shown)).toBe(0)
  })

  test('plays a stretch that was only waiting in the time it is given, and leaves the rest alone', () => {
    const times = shown.events.map(([interval]) => interval)
    // The library after a second and a half, and the pause before Enter: as recorded.
    expect(times[2]).toBe(1.5)
    // Six seconds of starting become a second and a half, each event in its share: one second
    // and half a second. The first also carries the half second of the marker before it.
    expect(times[3]).toBe(1.5)
    expect(times[4]).toBe(0.5)
    // The time of a marker that was taken out goes to the event after it.
    expect(times[5]).toBe(1.5)
    // Twenty seconds of waiting for the answer become two.
    expect(times[6]).toBe(1.1)
    expect(times[7]).toBe(1)
    expect(times[8]).toBe(0.4)
    expect(duration(shown)).toBeCloseTo(1.5 + 0.5 + 1.5 + 1.5 + 0.5 + 2, 5)
    expect(duration(recorded())).toBeCloseTo(32.1, 5)
  })

  test('a stretch that is short already is not made longer', () => {
    const same = shorten(recorded(), [{ from: 1, atMost: 60 }])
    // Four seconds as recorded, and the half second of the marker before it.
    expect(same.events[3]?.[0]).toBe(4.5)
    expect(same.events[4]?.[0]).toBe(2)
  })

  test('a recording without its markers is refused, and so is a stretch it does not have', () => {
    const bare: Cast = { header: { version: 3 }, events: [[1, 'o', 'x']] }
    expect(() => shorten(bare, [])).toThrow('needs a marker')
    expect(() => shorten(recorded(), [{ from: 4, atMost: 1 }])).toThrow('no stretch')
  })

  test('is read and written as asciinema writes it', () => {
    const text = writeCast(recorded())
    expect(text.split('\n')[0]).toBe(
      '{"version":3,"term":{"cols":90,"rows":26},"command":"mclaude"}',
    )
    expect(parseCast(`${text}# a comment\n`)).toEqual(recorded())
    expect(() => parseCast('{"version":2}\n')).toThrow('not an asciicast v3')
  })
})

describe('what a take must not hold', () => {
  const secret = {
    key: 'sk-ant-api03-Zq7Hx2LmN8pRt4VwY6bC0dEfG1hJkS3u',
    user: 'jordan',
    host: 'ridgeback',
    folders: ['/home/jordan', '/home/jordan/dev/metaclaude'],
  }
  const take = (...output: string[]): Cast => ({
    header: { version: 3, term: { cols: 90, rows: 26 }, env: { SHELL: '/bin/bash' } },
    events: output.map((data) => [0.1, 'o', data]),
  })

  test('a clean take holds nothing, with its made-up home and its slash commands', () => {
    const clean = take(
      'Claude Code v2.1.337\r\n',
      '\u001b[1mHaiku 5.5\u001b[0m · API Usage Billing\r\n~/work/importer\r\n',
      'work ✔  API key from ANTHROPIC_API_KEY  ~/.claude-work  --model haiku\r\n',
      'Metaclaude · instance work · 2 attached · /mclaude opens the library\r\n',
    )
    expect(leaks(clean, secret)).toEqual([])
  })

  test('the key, any six characters of it, and the shape of any key', () => {
    expect(leaks(take(`key: ${secret.key}`), secret)).toContain('the key')
    // A masked form shows the end of it.
    expect(leaks(take('Use this key? …kS3u ends in hJkS3u'), secret)).toEqual(['a part of the key'])
    // Colors between its characters do not hide it from the text as it reads.
    expect(leaks(take('\u001b[2mhJk\u001b[0mS3u'), secret)).toEqual(['a part of the key'])
    // The start that every key shares is not a part of this one, but a key of that shape is one too many.
    expect(leaks(take('sk-ant-api03-'), secret)).toEqual(['the shape of a key'])
    expect(leaks(take('ANTHROPIC_API_KEY'), secret)).toEqual([])
  })

  test('the name of the person and of the machine, in any case', () => {
    expect(leaks(take('Welcome back, Jordan'), secret)).toEqual(['the user name'])
    expect(leaks(take('jordan@RIDGEBACK:~$ '), secret)).toEqual(['the user name', 'the host name'])
  })

  test('a folder of the machine, and any real path', () => {
    expect(leaks(take('Read(/home/jordan/dev/metaclaude/x.ts)'), secret)).toEqual([
      'the user name',
      'a folder of this machine',
      'a real path',
    ])
    expect(leaks(take('Read(/tmp/mclaude-demo-ab12/home/.mclaude/run/1/x.md)'), secret)).toEqual([
      'a real path',
    ])
    expect(leaks(take('C:\\Users\\someone'), secret)).toEqual(['a real path'])
  })

  test('the header is searched too, but the shell it names is not a path of the person', () => {
    const named: Cast = { ...take('fine'), header: { version: 3, title: 'by jordan' } }
    expect(leaks(named, secret)).toEqual(['the user name'])
    expect(leaks(take('fine'), secret)).toEqual([])
  })

  test('text is read as a person reads it: without the sequences that color and move', () => {
    expect(
      readable(
        '\u001b[38;2;255;121;198mwork\u001b[39m \u001b[2K\u001b[1A·\u001b]0;title\u0007 done',
      ),
    ).toBe('work · done')
  })
})

describe('the made-up world of the recording', () => {
  const home = join(mkdtempSync(join(tmpdir(), 'mclaude-world-')), 'home')
  writeWorld(home)
  afterAll(() => rmSync(resolve(home, '..'), { recursive: true, force: true }))
  const fileOf = (instance: string, sessionId: string) => {
    const projects = join(home, `.claude-${instance}`, 'projects')
    for (const folder of readdirSync(projects)) {
      const file = join(projects, folder, `${sessionId}.jsonl`)
      try {
        statSync(file)
        return file
      } catch {
        // In another project's folder.
      }
    }
    throw new Error(`No conversation ${sessionId} in ${instance}.`)
  }

  test('has two instances that take the key from the environment, and stores none', () => {
    const config = loadConfig(join(home, '.mclaude'), { HOME: home })
    expect(config.instances.map((instance) => instance.name)).toEqual(['work', 'personal'])
    expect(config.instances.map((instance) => instance.configDir)).toEqual([
      join(home, '.claude-work'),
      join(home, '.claude-personal'),
    ])
    for (const instance of config.instances) {
      expect(instance.passEnv).toEqual(['ANTHROPIC_API_KEY'])
      expect(instance.env).toEqual({})
    }
    // The session of the recording runs on the smallest model.
    expect(config.instances[0]?.defaultFlags).toEqual(['--model', 'haiku'])
    expect(readFileSync(join(home, '.mclaude/config.json'), 'utf8')).not.toContain('sk-')
  })

  test('the long conversation is one the parser reads, named and placed as the recording says', async () => {
    const summary = await summarizeTranscript(fileOf('work', LONG.sessionId))
    expect(LONG.sessionId).toStartWith('3f2a')
    expect(summary.label).toBe('Nightly import job fails on empty files')
    expect(summary.cwd).toBe(join(home, 'work/importer'))
    expect(summary.unreadable).toBe(0)
    // Long enough to look like a real session.
    expect(summary.prompts).toBe(longConversation().length)
    expect(longConversation().length).toBeGreaterThan(60)
    expect(summary.lastActiveAt).toBe('2026-11-20T09:07:00.000Z')
  })

  test('it holds one decision that was made one way first and another way later', () => {
    const said = longConversation().map(([, answered]) => answered)
    const first = said.findIndex((text) => text.includes('fail the whole run when a file is empty'))
    const later = said.findIndex((text) =>
      text.includes('skip empty files, log the name of each one'),
    )
    expect(first).toBeGreaterThanOrEqual(0)
    expect(later).toBeGreaterThan(first + 30)
    expect(said[later]).toContain(
      'The earlier rule, to fail the run on any empty file, is dropped.',
    )
    // The reason the question asks for.
    expect(longConversation()[later]?.[0]).toContain('sends an empty file on days with no orders')
    // The question the recording in the README asks. A take that asks another needs another alt text.
    expect(QUESTION).toBe(
      'What did we decide about empty files in the nightly import, and why? Two sentences.',
    )
    expect(readFileSync(join(ROOT, 'README.md'), 'utf8')).toContain(QUESTION)
  })

  test('the tips Claude Code shows while it works are off in both instances, by its documented setting', () => {
    for (const name of ['work', 'personal']) {
      expect(
        JSON.parse(readFileSync(join(home, `.claude-${name}`, 'settings.json'), 'utf8')),
      ).toEqual({
        spinnerTipsEnabled: false,
      })
    }
  })

  test('a take counts when its last frame holds the question, the whole answer and where it came from', () => {
    const rule = '─'.repeat(90)
    const window = (...said: string[]) =>
      [
        ...said,
        '',
        rule,
        '❯ ',
        rule,
        '  Metaclaude · instance work · 2 attached: rules/git.md, 3f2a91c4 Nightly import job…',
      ].join('\n')
    const question =
      '❯ What did we decide about empty files in the nightly import, and why? Two sentences.'
    expect(
      lastFrameHolds(
        window(
          question,
          '',
          '● We decided to skip empty files. This comes from conversation 3f2a91c4.',
        ),
      ),
    ).toEqual({ question: true, answer: true, source: true })
    // A long answer has pushed the question off the window: the answer is not whole.
    expect(
      lastFrameHolds(window('  …and report the count. Source: conversation 3f2a91c4.')),
    ).toEqual({
      question: false,
      answer: false,
      source: false,
    })
    // The row names the conversation in every take. That is not the answer naming its source.
    expect(lastFrameHolds(window(question, '', '● We decided to skip empty files.'))).toEqual({
      question: true,
      answer: true,
      source: false,
    })
    // Its name counts as much as its ID.
    expect(
      lastFrameHolds(
        window(question, '● Skip them. From "Nightly import job fails on empty files".'),
      ).source,
    ).toBe(true)
    // While the search runs in the background, Claude says that it waits, and may name the
    // conversation there. That is not the answer naming its source either: the answer is what
    // stands after the search's message has arrived.
    const waiting = [
      question,
      '● mclaude:conversation-search(Search attached conversation on empty files)',
      '  ⎿  Backgrounded agent (↓ to manage · ctrl+o to expand)',
      '● I asked the agent to check the "Nightly import job fails on empty files" conversation',
      '  (3f2a91c4). It is still running.',
      '✻ Waiting for 1 background agent to finish',
      '› Message from @mclaude-conversation… (ctrl+o to expand)',
    ]
    expect(
      lastFrameHolds(
        window(...waiting, '● The decision is to skip empty files, since 2026-11-20.'),
      ),
    ).toEqual({ question: true, answer: true, source: false })
    expect(
      lastFrameHolds(
        window(
          ...waiting,
          '● We decided to skip empty files. This comes from conversation 3f2a91c4.',
        ),
      ),
    ).toEqual({ question: true, answer: true, source: true })
  })

  test('the words that are typed find it in "work" and one conversation in "personal", and nothing else', () => {
    const holds = (text: string) => text.toLowerCase().includes(SEARCH)
    const found = conversations()
      .filter((made) => holds(made.title) || made.exchanges.some((pair) => pair.some(holds)))
      .map((made) => `${made.instance}: ${made.title}`)
    expect(found).toEqual([
      'work: Nightly import job fails on empty files',
      'personal: Shell script to tidy downloads',
    ])
    // The pinned file is not among the results, so the long conversation is the first of them.
    expect(holds(readFileSync(join(home, '.claude-work', PINNED), 'utf8'))).toBe(false)
  })

  test('something is pinned, with a name short enough for the row under the prompt', () => {
    expect(loadPins(join(home, '.mclaude')).map((pin) => pin.asset)).toEqual([
      { instance: 'work', kind: 'memory', name: PINNED },
    ])
    // The row names what is attached on one line of 90 columns: the pin, then the conversation.
    expect(PINNED.length).toBeLessThanOrEqual(12)
    // It says nothing about the importer, so it cannot answer the question.
    expect(readFileSync(join(home, '.claude-work', PINNED), 'utf8')).not.toMatch(/import/i)
  })

  test('before a take, what an earlier session left is taken out, and the made-up conversations stay', () => {
    const project = resolve(fileOf('work', LONG.sessionId), '..')
    const left = join(project, 'c9e7cd67-0000-4000-8000-000000000001.jsonl')
    Bun.write(left, '{}\n')
    forgetSessions(home)
    const kept = readdirSync(project).sort()
    expect(kept).toEqual(
      conversations()
        .filter((made) => made.instance === 'work')
        .map((made) => `${made.sessionId}.jsonl`)
        .sort(),
    )
  })
})

describe('docs/demo.gif', () => {
  const bytes = readFileSync(join(ROOT, 'docs/demo.gif'))

  /** The size of a GIF in pixels and the time each of its frames stays, in hundredths of a second. */
  function framesOf(gif: Buffer): { width: number; height: number; delays: number[] } {
    const width = gif.readUInt16LE(6)
    const height = gif.readUInt16LE(8)
    const flags = gif[10] as number
    let at = 13 + (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0)
    const delays: number[] = []
    const skipBlocks = () => {
      while ((gif[at] as number) !== 0) at += (gif[at] as number) + 1
      at++
    }
    while (at < gif.length && gif[at] !== 0x3b) {
      if (gif[at] === 0x21) {
        // An extension. The one that says how long the next frame stays is 0xF9.
        if (gif[at + 1] === 0xf9) delays.push(gif.readUInt16LE(at + 4))
        at += 2
        skipBlocks()
      } else if (gif[at] === 0x2c) {
        const local = gif[at + 9] as number
        at += 10 + (local & 0x80 ? 3 * 2 ** ((local & 7) + 1) : 0) + 1
        skipBlocks()
      } else {
        throw new Error('Not a GIF this test can read.')
      }
    }
    return { width, height, delays }
  }

  test('is a GIF of at most 2 MB and 30 seconds, whose last frame stays for three', () => {
    expect(bytes.subarray(0, 6).toString('latin1')).toBe('GIF89a')
    expect(bytes.length).toBeLessThan(2 * 1024 * 1024)
    const { delays } = framesOf(bytes)
    const seconds = delays.reduce((sum, delay) => sum + delay, 0) / 100
    expect(seconds).toBeLessThanOrEqual(30)
    expect(seconds).toBeGreaterThan(15)
    expect(delays.at(-1)).toBe(300)
    // Each screen stays long enough to be read: the first, the library, the results, the list, the question.
    expect(delays.filter((delay) => delay >= 100).length).toBeGreaterThanOrEqual(6)
  })

  test('is drawn in the frame it shares with the first screen: 90 by 32, at twice the width it is shown at', () => {
    // Out of date? Run: bun scripts/demo/run.ts again
    const { width, height } = framesOf(bytes)
    expect({ width, height }).toEqual(PIXELS)
    expect(SIZE).toEqual({ columns: 90, rows: 32 })
    // Shown at half of what it is drawn at, a screen with two pixels to a point shows it pixel for pixel.
    expect(width).toBe(SHOWN_WIDTH * 2)
    // agg puts one column of room on each side and half a row above and below.
    const cell = width / (SIZE.columns + 2)
    const row = height / (SIZE.rows + 1)
    // The text is the size that was asked for: a row is 1.3 times as high, and a character about 0.6 times as wide.
    expect(row / FONT_SIZE).toBeCloseTo(1.3, 1)
    expect(cell / FONT_SIZE).toBeCloseTo(0.6, 1)
  })

  test('has the background and the text color of the pictures', () => {
    const [background, text] = THEME.split(',')
    expect(`#${background}`).toBe(BACKGROUND)
    expect(`#${text}`).toBe(TEXT)
  })
})
