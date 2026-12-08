import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ICON_BACKGROUND, ICON_CELL, icon } from '../scripts/icon.ts'
import { BACKGROUND, CELL, fromAnsi, picture, ROW } from '../scripts/screenshots.ts'
import { LOGO_CELLS, LOGO_COLORS, logoRows } from '../src/ui/logo.ts'

const ROOT = join(import.meta.dir, '..')
const filled = LOGO_CELLS.join('').split('X').length - 1

describe('the mark', () => {
  test('is an M, the same from the left as from the right', () => {
    expect(LOGO_CELLS.every((row) => row.length === 10)).toBe(true)
    for (const row of LOGO_CELLS) expect([...row].reverse().join('')).toBe(row)
    // Two legs all the way down, joined across the third row.
    for (const row of LOGO_CELLS) expect(row.startsWith('XX') && row.endsWith('XX')).toBe(true)
    expect(LOGO_CELLS[2]).toBe('XXXXXXXXXX')
  })

  test('is drawn on a screen as three rows of five block characters', () => {
    expect(logoRows()).toEqual(['█▙ ▟█', '█▜█▛█', '█ ▀ █'])
    expect(LOGO_COLORS).toHaveLength(logoRows().length)
  })

  test('every group of four cells has a block character', () => {
    expect(logoRows(['X.', '.X'])).toEqual(['▚'])
    expect(logoRows(['.X', 'X.'])).toEqual(['▞'])
    expect(logoRows(['XX', '..'])).toEqual(['▀'])
    expect(logoRows(['.X', '.X'])).toEqual(['▐'])
    // An odd row or column counts as empty past its end.
    expect(logoRows(['XXX'])).toEqual(['▀▘'])
  })
})

describe('the row in a session', () => {
  test("carries the mark's three colors, in the mark's order: the name, the instance, the command", () => {
    // The plugin cannot read the launcher's files, so it has the colors written out.
    const mod = readFileSync(join(ROOT, 'plugin/hooks/register.ts'), 'utf8')
    const color = (name: string) => new RegExp(`const ${name} = '(#[0-9a-f]{6})'`).exec(mod)?.[1]
    expect(color('ROW_NAME_COLOR')).toBe(LOGO_COLORS[0])
    expect(color('ROW_COMMAND_COLOR')).toBe(LOGO_COLORS[2])
    // The instance's name is in a pinker pink than the mark's middle band: as text
    // on one line, the mark's rose reads as the red of an alert.
    const pink = color('ROW_INSTANCE_COLOR') ?? ''
    expect(pink).toBe('#ff79c6')
    const part = (at: number) => Number.parseInt(pink.slice(at, at + 2), 16)
    const [red, green, blue] = [part(1), part(3), part(5)]
    // Pink, not red: a good deal of blue in it, more than the error color of the screens has.
    expect(blue).toBeGreaterThan(180)
    expect(red).toBeGreaterThan(blue)
    expect(green).toBeLessThan(blue)
    // Each is used once, on one short word. What is attached keeps the terminal's own color.
    for (const name of ['ROW_NAME_COLOR', 'ROW_INSTANCE_COLOR', 'ROW_COMMAND_COLOR']) {
      expect(mod.split(`color: ${name}`)).toHaveLength(2)
    }
  })
})

describe('the icon', () => {
  const svg = icon()

  test('is the mark as a screen shows it: the same cells, in three flat bands of color', () => {
    // One shape for each row of block characters, in that row's color, from the top down.
    const bands = [...svg.matchAll(/<path fill="([^"]+)" d="([^"]+)"\/>/g)]
    expect(bands.map((band) => band[1])).toEqual([...LOGO_COLORS])
    // Nothing a terminal does not draw: no sweep of color, no shadow, no ornament.
    expect(svg).not.toContain('Gradient')
    expect(svg).not.toContain('opacity')
    expect(svg.match(/<rect /g)).toHaveLength(1)

    // Every box covers whole cells. Together they are the M, and each band is two rows of it.
    const across = LOGO_CELLS[0].length * ICON_CELL.width
    const left = (512 - across) / 2
    const top = (512 - LOGO_CELLS.length * ICON_CELL.height) / 2
    const drawn = LOGO_CELLS.map((row) => [...row].map(() => '.'))
    bands.forEach((band, index) => {
      for (const box of (band[2] as string).matchAll(/M([\d.]+) ([\d.]+)H([\d.]+)V([\d.]+)H/g)) {
        const [x0, y0, x1, y1] = box.slice(1).map(Number) as [number, number, number, number]
        const y = (y0 - top) / ICON_CELL.height
        expect(Math.floor(y / 2)).toBe(index)
        // A box may reach a hair under the next band, and no further.
        expect(y1 - y0 - ICON_CELL.height).toBeLessThan(1)
        for (let x = (x0 - left) / ICON_CELL.width; x < (x1 - left) / ICON_CELL.width; x++) {
          expect(drawn[y]?.[x]).toBe('.')
          ;(drawn[y] as string[])[x] = 'X'
        }
      }
    })
    expect(drawn.map((row) => row.join(''))).toEqual([...LOGO_CELLS])
    expect(drawn.flat().filter((cell) => cell === 'X')).toHaveLength(filled)
  })

  test("has the proportions of the mark on a screen, on a terminal's background", () => {
    // A cell of the mark is half a character each way, and a character is taller than wide.
    expect(ICON_CELL.height / ICON_CELL.width).toBeCloseTo(ROW / CELL, 1)
    expect(ICON_BACKGROUND).toBe(BACKGROUND)
    expect(svg).toContain(`<rect width="512" height="512" rx="104" fill="${BACKGROUND}"/>`)
  })

  test('is a square picture that says what it is', () => {
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"')
    expect(svg).toContain('<title>Metaclaude</title>')
    expect(icon(64)).toContain('width="64" height="64" viewBox="0 0 512 512"')
  })

  test('docs/icon.svg is what scripts/icon.ts draws', () => {
    // When this fails: bun run icon
    expect(readFileSync(join(ROOT, 'docs/icon.svg'), 'utf8')).toBe(svg)
  })
})

describe('the pictures of the screens', () => {
  const ESC = '\u001B'

  test('terminal colors become the spans a picture is drawn from', () => {
    const line = fromAnsi(
      `${ESC}[1mMetaclaude${ESC}[22m ${ESC}[38;2;153;153;153m0.1.0${ESC}[39m ${ESC}[7mbar${ESC}[27m`,
    )
    expect(line).toEqual([
      { text: 'Metaclaude', bold: true },
      { text: ' ' },
      { text: '0.1.0', color: 'rgb(153,153,153)' },
      { text: ' ' },
      { text: 'bar', inverse: true },
    ])
  })

  test('block characters are drawn as blocks, and words are placed by their column', () => {
    const svg = picture(
      [
        [
          { text: '█▙', color: '#ff9a4d' },
          { text: '   two words   next', bold: true },
        ],
      ],
      'a test',
    )
    // The full block, and the three quarters of the other one: no font is asked to draw them.
    expect(svg).not.toContain('█')
    expect(svg.match(/<rect [^>]*fill="#ff9a4d"/g)).toHaveLength(3)
    // "two words" starts in column 5 and "next" in column 17, each 8.4 wide a character.
    expect(svg).toContain('<text x="56.0" y="54" textLength="75.6"')
    expect(svg).toContain('>two words</text>')
    expect(svg).toContain('<text x="156.8" y="54" textLength="33.6"')
  })
})
