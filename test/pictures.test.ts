// The README's pictures that have a test of their own.
//
// `docs/attach.svg` is what Metaclaude is for. It is drawn by the library's
// own code, so the picture cannot show what the screen does not do. These
// tests hold the file to what the script draws, and the picture to what it
// has to show at its smaller size.
//
// `docs/first-screen.svg` stands beside the recording at the top of the
// README. The two are a pair, so the picture is held to the recording's
// window, size in pixels, background and made-up world.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { FONT_SIZE, PIXELS, SIZE } from '../scripts/demo/frame.ts'
import { writeWorld } from '../scripts/demo/world.ts'
import {
  ATTACH_SIZE,
  ATTACH_TITLE,
  attachLines,
  attachPicture,
  BACKGROUND,
  FIRST_TITLE,
  firstLines,
  PAIR,
  picture,
  wordsOf,
} from '../scripts/screenshots.ts'
import { loadConfig } from '../src/instances/config.ts'
import { VERSION } from '../src/names.ts'

const ROOT = resolve(import.meta.dir, '..')
const rows = attachLines().map((line) => line.map((part) => part.text).join(''))
const at = (text: string) => rows.findIndex((row) => row.includes(text))

/**
 * What keeps a text from being XML, or undefined when nothing does: every tag
 * reads, with its attributes in double quotes, the tags close in order, and
 * no text or value holds a bare `<` or `&`. GitHub hands a picture to the
 * browser as an image, and a browser draws nothing of an SVG that is not XML.
 */
function flaw(xml: string): string | undefined {
  const TAG = /^<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/
  const BARE = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/
  const open: string[] = []
  let rest = xml.trim()
  while (rest !== '') {
    if (rest.startsWith('<')) {
      const tag = TAG.exec(rest)
      if (!tag) return `a tag that does not read: ${rest.slice(0, 80)}`
      const [whole, closing, name, attributes, alone] = tag
      if (BARE.test(attributes ?? '')) return `a bare & in <${name}>`
      if (closing) {
        if (open.pop() !== name) return `</${name}> closes nothing`
      } else if (!alone) {
        open.push(name as string)
      }
      rest = rest.slice(whole.length)
    } else {
      const end = rest.indexOf('<')
      const text = end === -1 ? rest : rest.slice(0, end)
      if (open.length === 0) return `text outside the picture: ${text.slice(0, 80)}`
      if (text.includes('>') || BARE.test(text))
        return `text that is not escaped: ${text.slice(0, 80)}`
      rest = end === -1 ? '' : rest.slice(end)
    }
  }
  return open.length > 0 ? `<${open.at(-1)}> is never closed` : undefined
}

describe('every picture', () => {
  test('under docs/ is XML, so that GitHub draws it', () => {
    const pictures = readdirSync(join(ROOT, 'docs')).filter((name) => name.endsWith('.svg'))
    expect(pictures).toContain('attach.svg')
    for (const name of pictures) {
      const wrong = flaw(readFileSync(join(ROOT, 'docs', name), 'utf8'))
      expect({ name, wrong }).toEqual({ name, wrong: undefined })
    }
  })

  test('keeps a double quote in its words inside the attribute that holds them', () => {
    const svg = picture(attachLines(), 'Enter on "Attach" & <more>', ATTACH_SIZE.columns)
    expect(svg).toContain('aria-label="Enter on &quot;Attach&quot; &amp; &lt;more&gt;">')
    expect(svg).toContain('<title>Enter on "Attach" &amp; &lt;more&gt;</title>')
    expect(flaw(svg)).toBeUndefined()
  })

  test('is checked by something that sees a value cut short, an open tag and a bare &', () => {
    expect(flaw('<svg aria-label="say "this" now"><title>t</title></svg>')).toStartWith(
      'a tag that does not read',
    )
    expect(flaw('<svg><g><title>t</title></svg>')).toBe('</svg> closes nothing')
    expect(flaw('<svg><title>a & b</title></svg>')).toStartWith('text that is not escaped')
    expect(flaw('<svg><title>a &amp; b</title><rect width="1"/></svg>')).toBeUndefined()
  })
})

describe("the README's first picture", () => {
  test('docs/attach.svg is what scripts/screenshots.ts draws', () => {
    // Out of date? Run: bun run screenshots
    expect(readFileSync(join(ROOT, 'docs/attach.svg'), 'utf8')).toBe(attachPicture())
  })

  test('is smaller than the other pictures, and nothing in it is cut', () => {
    expect(ATTACH_SIZE).toEqual({ columns: 84, rows: 24 })
    expect(rows).toHaveLength(24)
    for (const row of rows) {
      expect(row.length).toBeLessThanOrEqual(84)
      // A row that does not fit ends in three dots in one character.
      expect(row).not.toContain('…')
    }
    // The header with its legend is the widest row with words, and it is whole.
    expect(rows[0]).toBe(
      ' Metaclaude library · personal     ● pinned for every session   ○ this session only',
    )
    expect(attachPicture()).toStartWith('<svg xmlns="http://www.w3.org/2000/svg" width="734" ')
  })

  test('shows a session of "personal" with two items of "work" attached: one pinned, one for this session', () => {
    expect(rows[3]).toBe('  ▾ Attached to this session  2')
    expect(rows[4]).toBe('    ● CLAUDE.md (user instructions)  work · 1.8 KB')
    expect(rows[5]).toBe('    ○ 3f2a91c4 Nightly import job fails on empty files  work · 412 KB')
    expect(rows[6]).toBe("  ▸ personal  this session's instance")
  })

  test('shows the tree of "work" down to a conversation that is not attached', () => {
    const work = at('▾ work')
    expect(rows.slice(work + 1, work + 5).map((row) => row.trim())).toEqual([
      '▸ Memory files  31',
      '▸ Skills  6',
      '▾ Conversations  620',
      '▾ Recent, from every project  20',
    ])
    // Neither mark stands before it: it is not attached.
    expect(rows[work + 5]).toBe(
      '          a17c3e55 Retry budget for the flaky CI tests  184 KB · 2026-11-21',
    )
  })

  test('has the list of actions open on it, with the pointer on "Attach to this session"', () => {
    const top = at('╭─ a17c3e55 Retry budget for the flaky CI tests ')
    // The conversation is the last row above the list.
    expect(rows[top - 1]).toContain('a17c3e55 Retry budget for the flaky CI tests  184 KB')
    expect(rows.slice(top + 1, top + 7).map((row) => row.replace(/[│]/g, '').trim())).toEqual([
      'Read it',
      '❯ Attach to this session',
      'Pin: attach it in every session',
      'Summarize: write a summary to attach in its place',
      'Archive a copy that outlives the cleanup',
      'Cancel',
    ])
    // Nothing of the tree shows under the list: the row after it is empty.
    expect(rows[top + 7]).toMatch(/^ ╰─+╯$/)
    expect(rows[top + 8]).toBe('')
    expect(rows.at(-2)).toBe(' work/conversation/a17c3e55')
  })

  test('says in words what it shows, for someone who cannot see it', () => {
    expect(ATTACH_TITLE).toContain('inside a session of the instance personal')
    expect(ATTACH_TITLE).toContain('"Attach to this session"')
    const svg = attachPicture()
    expect(svg).toContain('<title>The Metaclaude library inside a session')
    // The line under the picture in the README says the same, and no more than the picture does.
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
    expect(readme).toContain(
      '<sub>A session in the personal account, with a memory file and a conversation from the work account attached. Enter on a conversation offers to attach it, pin it or summarize it.</sub>',
    )
  })
})

describe('the first screen beside the recording', () => {
  const file = readFileSync(join(ROOT, 'docs/first-screen.svg'), 'utf8')

  /** The words of a picture in the recording's frame, row by row, from where each run of text is put. */
  function rowsOf(svg: string): string[] {
    const found = Array.from({ length: SIZE.rows }, () => '')
    for (const [, x, y, text = ''] of svg.matchAll(
      /<text x="([\d.]+)" y="([\d.]+)"[^>]*>([^<]*)<\/text>/g,
    )) {
      const row = Math.round((Number(y) - PAIR.baseline - PAIR.above) / PAIR.row)
      const column = Math.round((Number(x) - PAIR.side) / PAIR.cell)
      const words = text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
      found[row] = (found[row] as string).padEnd(column) + words
    }
    return found
  }
  const shown = rowsOf(file)

  test('docs/first-screen.svg is what the first screen draws, in a window of 90 by 32', async () => {
    const lines = await firstLines()
    expect(lines).toHaveLength(32)
    for (const row of wordsOf(lines)) expect(row.length).toBeLessThanOrEqual(90)
    // Out of date? Run: bun run screenshots
    expect(shown).toEqual(wordsOf(lines))
    expect(shown[0]).toContain(`Metaclaude ${VERSION}`)
    expect(shown[5]).toBe('  Choose an instance')
    // The keys are on the last row but one, as in the recording's first frame.
    expect(shown[30]).toStartWith('  ↑↓ move · Enter or 1-2 open an instance')
    expect(shown[31]).toBe('')
  })

  test('has the size of the recording in pixels, so the two are the same height at the same width', () => {
    const gif = readFileSync(join(ROOT, 'docs/demo.gif'))
    const recording = { width: gif.readUInt16LE(6), height: gif.readUInt16LE(8) }
    expect(recording).toEqual(PIXELS)
    expect(file).toStartWith(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${PIXELS.width}" height="${PIXELS.height}" viewBox="0 0 ${PIXELS.width} ${PIXELS.height}" `,
    )
    // The frame is agg's: one column of room on each side, half a row above and below.
    expect(PAIR.cell * (SIZE.columns + 2)).toBeCloseTo(PIXELS.width, 6)
    expect(PAIR.row * (SIZE.rows + 1)).toBeCloseTo(PIXELS.height, 6)
    expect(PAIR.side).toBe(PAIR.cell)
    expect(PAIR.above + PAIR.under).toBeCloseTo(PAIR.row, 6)
    // And the text is the size agg draws it at.
    expect(PAIR.font).toBe(FONT_SIZE)
    expect(file).toContain(` font-size="${FONT_SIZE}">`)
  })

  test('looks like the recording, not like a window: its background, square corners and no bar with dots', () => {
    expect(file).toContain(`<rect width="100%" height="100%" fill="${BACKGROUND}"/>`)
    expect(file).not.toContain(' rx="')
    expect(file).not.toContain('<circle')
    // The other pictures keep their window.
    expect(attachPicture()).toContain(
      `<rect width="100%" height="100%" rx="10" fill="${BACKGROUND}"/>`,
    )
    expect(attachPicture()).toContain('<circle')
  })

  describe('and the made-up world of the recording', () => {
    const home = join(mkdtempSync(join(tmpdir(), 'mclaude-pair-')), 'home')
    afterAll(() => rmSync(resolve(home, '..'), { recursive: true, force: true }))

    test('the same instances in the same order, with the same default, folders and flags', () => {
      writeWorld(home)
      const config = loadConfig(join(home, '.mclaude'), { HOME: home })
      expect(config.instances.map((instance) => instance.name)).toEqual(['work', 'personal'])
      const at = shown.findIndex((row) => row.includes(' 1  '))
      config.instances.forEach((instance, index) => {
        const row = shown[at + index] as string
        expect(row).toContain(` ${index + 1}  ${instance.name}`)
        expect(row).toContain(`~/.claude-${instance.name}`)
        expect(instance.configDir).toBe(join(home, `.claude-${instance.name}`))
        if (instance.defaultFlags.length > 0) expect(row).toEndWith(instance.defaultFlags.join(' '))
        // The default has the check mark, and the pointer starts on it.
        expect(row.includes('✔')).toBe(instance.name === config.defaultInstance)
      })
      expect(shown[at]).toStartWith('  ❯ 1  work ✔')
      expect(shown[at + 2]).toBe('')
      // One item is pinned in the recording's world.
      expect(shown.find((row) => row.startsWith('  Library'))).toBe(
        '  Library   1 pinned for every session',
      )
      // The one thing that differs: the recording's instances use a key, and the picture shows a login each.
      expect(shown[at]).toContain('claude.ai login')
      expect(shown[at + 1]).toContain('claude.ai login')
    })
  })

  test('says in words what it shows, for someone who cannot see it', () => {
    expect(FIRST_TITLE).toStartWith(
      'The first screen of Metaclaude: two instances to choose from, work and personal',
    )
    expect(file).toContain(`<title>${FIRST_TITLE}</title>`)
    expect(flaw(file)).toBeUndefined()
  })
})
