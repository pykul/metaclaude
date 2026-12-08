// A guard for the documents a stranger reads: the README, CONTRIBUTING.md,
// SECURITY.md and the pages under docs/.
//
// - None of them says "past conversation". A conversation is already what a
//   session left behind: see "Words" in docs/design/spec.md.
// - Every relative link and picture in them points at a file that exists, and
//   a link to a heading at a heading that exists.
// - The README states no number by hand. What was measured is written by the
//   benchmark's report, the lowest Claude Code version is the one the code
//   holds, and the answer it quotes is one the benchmark recorded.

import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { CONVERSATIONS } from '../scripts/bench/library.ts'
import { COST_END, COST_START, cost, RESULTS, withMeasured } from '../scripts/bench/report.ts'
import type { Report } from '../scripts/bench/run.ts'
import { PIXELS, SHOWN_WIDTH } from '../scripts/demo/frame.ts'
import { MIN_CLAUDE_VERSION, VERSION } from '../src/names.ts'
import { ruledOut } from './helpers/words.ts'

const ROOT = resolve(import.meta.dir, '..')
const pagesIn = (folder: string) =>
  readdirSync(join(ROOT, folder))
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => join(folder, name))

/** What a visitor and a user read. */
const PAGES = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', ...pagesIn('docs')]
/** The working documents: their links are checked, and their words are their own. */
const DESIGN = pagesIn('docs/design')
const read = (page: string) => readFileSync(join(ROOT, page), 'utf8')

/** A heading as GitHub names it in a link: lower case, no punctuation, a hyphen for each space. */
function anchor(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-')
}

function anchorsOf(text: string): Set<string> {
  const headings = [...text.matchAll(/^#{1,6} +(.+)$/gm)].map((match) => match[1] as string)
  return new Set(headings.map(anchor))
}

/** Where the links and pictures of a page point: Markdown links, and `href` and `src` in HTML. */
function targetsOf(text: string): string[] {
  // A fenced block shows text as it is typed, so nothing in it is a link.
  const prose = text.replace(/^(`{3,})[^\n]*\n[\s\S]*?\n\1 *$/gm, '')
  return [
    ...[...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1] as string),
    ...[...prose.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((match) => match[1] as string),
  ]
}

/** The links of a page that lead nowhere, each as a line that names it. */
function brokenLinks(page: string): string[] {
  const text = read(page)
  const broken: string[] = []
  for (const target of targetsOf(text)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue
    const [path = '', heading] = target.split('#')
    const file = path === '' ? join(ROOT, page) : resolve(ROOT, dirname(page), path)
    if (!existsSync(file)) {
      broken.push(`${page}: ${target} names no file`)
    } else if (heading !== undefined && file.endsWith('.md')) {
      if (!anchorsOf(readFileSync(file, 'utf8')).has(heading)) {
        broken.push(`${page}: ${target} names no heading`)
      }
    }
  }
  return broken
}

/** The question and the answer of the exchange a page shows, or null when it shows none. */
function exchangeOf(text: string): { question: string; answer: string } | null {
  const block = /```\n> ([^\n]+)\n\n((?: {2}[^\n]+\n)+)```/.exec(text)
  if (!block) return null
  const answer = (block[2] as string)
    .split('\n')
    .map((line) => line.trim())
    .join(' ')
    .trim()
  return { question: block[1] as string, answer }
}

describe('the documents a stranger reads', () => {
  test('the pages are the ones this guard knows', () => {
    expect(PAGES).toEqual([
      'README.md',
      'CONTRIBUTING.md',
      'SECURITY.md',
      'docs/benchmark.md',
      'docs/guide.md',
      'docs/how-it-works.md',
      'docs/limits.md',
      'docs/questions.md',
    ])
    expect(DESIGN).toContain('docs/design/spec.md')
  })

  test('none of them says "past conversation"', () => {
    for (const page of PAGES) {
      const found = ruledOut(read(page)).filter((word) => /past conversation/i.test(word))
      expect(found.map((word) => `${word} in ${page}`)).toEqual([])
    }
  })

  test('every relative link and picture points at something that exists', () => {
    expect([...PAGES, ...DESIGN].flatMap(brokenLinks)).toEqual([])
    // The guard itself: a link to a missing file and one to a missing heading are both found.
    expect(anchor('Privacy and safety')).toBe('privacy-and-safety')
    expect(anchor('A fresh session, with the old one attached')).toBe(
      'a-fresh-session-with-the-old-one-attached',
    )
    expect(targetsOf('[a](b.md#c) <img src="d.svg"> [e](https://f.example)')).toEqual([
      'b.md#c',
      'https://f.example',
      'd.svg',
    ])
    expect(targetsOf('```sh\n[not](a-link.md)\n```\n')).toEqual([])
  })
})

describe('the README states nothing by hand', () => {
  const readme = read('README.md')
  const report = JSON.parse(readFileSync(RESULTS, 'utf8')) as Report

  test('what was measured is what the report writes, near the top and under "Measured"', () => {
    // Out of date? Run: bun run bench:report -- --write
    expect(readme).toBe(withMeasured(readme, report))
    const sentence = readme.slice(
      readme.indexOf(COST_START) + COST_START.length,
      readme.indexOf(COST_END),
    )
    expect(sentence).toBe(cost(report))
    expect(sentence).toMatch(/^An attached conversation costs about [\d,]+0 tokens of context\./)
    expect(sentence).toMatch(/costs about [\d,]+,000\.$/)
    // The sentence is in a bullet of the list at the top, not under a heading of its own.
    expect(readme.indexOf(COST_START)).toBeLessThan(readme.indexOf('\n## Install'))
  })

  test('the lowest Claude Code version is the one the code holds, wherever a page names it', () => {
    expect(readme).toContain(`${MIN_CLAUDE_VERSION} or later`)
    for (const page of PAGES) {
      const named = [
        ...read(page).matchAll(/(\d+\.\d+\.\d+) or later/g),
        ...read(page).matchAll(/lowest supported version is Claude Code (\d+\.\d+\.\d+)/g),
      ].map((match) => `${match[1]} in ${page}`)
      expect(named.filter((line) => !line.startsWith(`${MIN_CLAUDE_VERSION} `))).toEqual([])
    }
  })

  test('it names no version of Metaclaude, so its status line cannot go stale', () => {
    expect(readme).not.toContain(VERSION)
    expect(readme).not.toMatch(/\bversion \d/i)
    expect(readme).toContain('> **Status:** early.')
  })

  test('the exchange it shows is one the benchmark recorded, with six conversations attached', () => {
    const asked = CONVERSATIONS.find((conversation) => conversation.key === 'ci')?.question
    const plain = (text: string) => text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
    const recorded = report.runs
      .flatMap((run) => run.results)
      .filter((result) => result.attached === 6 && result.ok)
      .map((result) => plain(result.answer))
    for (const page of ['README.md', 'docs/guide.md']) {
      const shown = exchangeOf(read(page))
      expect(shown?.question).toBe(asked as string)
      // The page shows the start of the answer, and says with three dots that it goes on.
      const start = plain(shown?.answer ?? '').replace(/ \.\.\.$/, '')
      expect(start.length).toBeGreaterThan(100)
      expect(recorded.filter((answer) => answer.startsWith(start))).toHaveLength(1)
    }
  })

  test('the screens lead: the recording at the top, attaching and pinning in the quick start, commands in a fold', () => {
    const story = readme.indexOf('You know the session.')
    const start = readme.indexOf('\n## Quick start')
    const next = readme.indexOf('\n## The alternatives')
    // The mark, the recording with the first screen beside it, and one picture.
    expect(readme.match(/<img /g)).toHaveLength(4)
    // The recording of the move comes before the story.
    expect(readme.indexOf('docs/demo.gif')).toBeGreaterThan(readme.indexOf('docs/icon.svg'))
    expect(readme.indexOf('docs/demo.gif')).toBeLessThan(story)
    expect(readme).toContain('Waits are shortened.')
    // Under the story, the move as it is made on the screens, and no command.
    const lead = readme.slice(story, readme.indexOf('\n## Install'))
    expect(lead).toContain(
      'Run `mclaude`, find the session you cannot let go of, and choose "New session with this attached".',
    )
    expect(lead).not.toContain('--attach')
    // The quick start is the screens: one command, then three steps.
    const quick = readme.slice(start, next)
    expect(quick).toStartWith(
      '\n## Quick start\n\n```sh\nmclaude\n```\n\n1. **Open the library** with `l`.',
    )
    expect(quick.indexOf('docs/attach.svg')).toBeGreaterThan(quick.indexOf('Inside any session'))
    // The commands are there for who wants them, folded.
    const fold = quick.slice(quick.indexOf('<details>'), quick.indexOf('</details>'))
    expect(fold).toContain('<summary>The same from the shell</summary>')
    expect(fold).toContain('mclaude work --attach 3f2a')
    expect(quick.slice(0, quick.indexOf('<details>'))).not.toContain('--attach')
    // The search and the tree are pictures of the guide.
    expect(read('docs/guide.md')).toContain('src="search.svg"')
    expect(read('docs/guide.md')).toContain('src="library.svg"')
    // Out of date? Run: bun run screenshots
    expect(read('docs/home.svg')).toContain(`>${VERSION}<`)
  })

  test('the top is a pair: the recording and the first screen in one row, the same height, each a link to itself', () => {
    const row =
      /<p align="center">\n {2}<a href="(docs\/demo\.gif)"><img src="\1" alt="([^"]+)" width="(\d+)"><\/a>\n {2}<a href="(docs\/first-screen\.svg)"><img src="\4" alt="([^"]+)" width="(\d+)"><\/a>\n<\/p>\n(.*)\n/.exec(
        readme,
      )
    expect(row).not.toBeNull()
    const [, , recordingAlt = '', left, , screenAlt = '', right, under] = row as RegExpExecArray
    // It stands under the links, before the story.
    expect(row?.index).toBeGreaterThan(readme.indexOf('docs/icon.svg'))
    expect(row?.index).toBeLessThan(readme.indexOf('You know the session.'))

    // Only the width is set, so neither is ever stretched: the height follows from the picture's own size.
    const gif = readFileSync(join(ROOT, 'docs/demo.gif'))
    const recording = { width: gif.readUInt16LE(6), height: gif.readUInt16LE(8) }
    const size = /^<svg [^>]*? width="(\d+)" height="(\d+)"/.exec(read('docs/first-screen.svg'))
    const screen = { width: Number(size?.[1]), height: Number(size?.[2]) }
    const heights = [
      (Number(left) * recording.height) / recording.width,
      (Number(right) * screen.height) / screen.width,
    ]
    expect(heights[0]).toBe(heights[1] as number)
    expect(heights[0]).toBe(PIXELS.height / 2)
    expect([Number(left), Number(right)]).toEqual([SHOWN_WIDTH, SHOWN_WIDTH])
    // The recording is drawn at twice the width it is shown at, so it stays sharp when it is small.
    expect(recording.width).toBe(2 * Number(left))
    // Side by side where the README's column is about 830 pixels wide: under 810, with the space between the two.
    // The space is the line break between the two links, which is a space of text and gives way on a narrow screen.
    const space = 8
    expect(Number(left) + space + Number(right)).toBeLessThan(810)

    // The recording and the first screen each have an alt text of their own.
    expect(recordingAlt).toStartWith('A recording of Metaclaude with a real Claude Code session')
    expect(recordingAlt).toContain('Waits are shortened.')
    expect(screenAlt).toStartWith(
      'The first screen of Metaclaude, which the command mclaude opens.',
    )
    expect(screenAlt).toContain('work and personal')
    // One small centered line under the row says which is which.
    expect(under).toBe(
      '<p align="center"><sub>Left: a new session, started with an old one attached. Recorded from a real session. Right: what <code>mclaude</code> opens.</sub></p>',
    )
    // The picture of attaching and pinning is in the README, 720 pixels wide.
    expect(readme).toMatch(/<img src="docs\/attach\.svg" alt="[^"]+" width="720">/)
  })
})

describe('the one-line description', () => {
  // The line in `package.json` is the one on GitHub, in the repository's About field.
  const description = (JSON.parse(read('package.json')) as { description: string }).description

  test('fits the field GitHub has for it, and holds no digit and no word that is ruled out', () => {
    // GitHub's field takes 350 characters.
    expect(description.length).toBeLessThanOrEqual(350)
    expect(description.length).toBeGreaterThan(50)
    // A number in it would go stale, as a version or a count does.
    expect(description).not.toMatch(/\d/)
    expect(ruledOut(description)).toEqual([])
    // It is one line of whole sentences.
    expect(description).not.toContain('\n')
    expect(description).toEndWith('.')
  })

  test('the README says its first sentence under the headline, and the spec quotes both', () => {
    const first = description.slice(0, description.indexOf('. ') + 1)
    expect(first).toStartWith('Attach ')
    // The line under the README's headline.
    const under =
      /<b>Short sessions\. All the context you need\.<\/b>\n<\/p>\n\n<p align="center">\n {2}([^\n]+)\n<\/p>/.exec(
        read('README.md'),
      )?.[1]
    expect(under).toBe(first)
    const spec = read('docs/design/spec.md')
    expect(spec).toContain(`- Under it, in the README: ${first}\n`)
    expect(spec).toContain(
      `- Description, in \`package.json\` and on the repository: ${description}\n`,
    )
  })
})
