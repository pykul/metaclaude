// Draws Metaclaude's mark as SVG, as a terminal shows it at the top of the
// screens: the blocky M of `src/ui/logo.ts`, taller than wide because a
// character is, in three flat bands of color, one for each row of block
// characters. Nothing is added to it: no gradient, no shadow, no ornament.
// It sits on a tile in the color the pictures of the screens give a terminal.
//
// usage: bun scripts/icon.ts     writes docs/icon.svg
//
// `docs/icon.png` is the same picture as a 512 pixel PNG, made from this file
// with any SVG converter.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { LOGO_CELLS as CELLS, LOGO_COLORS as COLORS } from '../src/ui/logo.ts'

const DOCS = resolve(import.meta.dir, '../docs')

/** The background of a terminal in the pictures of the screens, `scripts/screenshots.ts`. */
export const ICON_BACKGROUND = '#1b1b1f'

/**
 * One cell of the mark: half a character across and half a line down. In the
 * pictures of the screens a character is 8.4 wide and 19 tall, and these keep
 * that shape, so the M here has the proportions of the M on a screen.
 */
export const ICON_CELL = { width: 28, height: 63 }

/** How many rows of cells one row of block characters holds, and so one band of color. */
const BAND = 2

export function icon(size = 512): string {
  const across = (CELLS[0] as string).length * ICON_CELL.width
  const down = CELLS.length * ICON_CELL.height
  const left = (512 - across) / 2
  const top = (512 - down) / 2
  const filled = (x: number, y: number) => CELLS[y]?.[x] === 'X'
  // One shape for each band, so that no seam shows between two cells of it at any size.
  const bands = COLORS.map((color, band) => {
    const boxes: string[] = []
    for (let y = band * BAND; y < (band + 1) * BAND; y++) {
      const row = CELLS[y] ?? ''
      for (let x = 0; x < row.length; x++) {
        if (!filled(x, y)) continue
        // The last row of a band reaches a hair under the next band, where that one is
        // filled too, so the tile never shows between two colors.
        const under = (at: number) => (y === (band + 1) * BAND - 1 && filled(at, y + 1) ? 0.6 : 0)
        // A run of cells that end alike is one box.
        let end = x
        while (filled(end + 1, y) && under(end + 1) === under(x)) end++
        const x0 = left + x * ICON_CELL.width
        const y0 = top + y * ICON_CELL.height
        const x1 = left + (end + 1) * ICON_CELL.width
        const y1 = y0 + ICON_CELL.height + under(x)
        boxes.push(`M${x0} ${y0}H${x1}V${y1}H${x0}Z`)
        x = end
      }
    }
    return `<path fill="${color}" d="${boxes.join('')}"/>`
  })
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512" role="img" aria-label="Metaclaude">`,
    '<title>Metaclaude</title>',
    `<rect width="512" height="512" rx="104" fill="${ICON_BACKGROUND}"/>`,
    ...bands,
    '</svg>',
    '',
  ].join('\n')
}

if (import.meta.main) {
  mkdirSync(DOCS, { recursive: true })
  writeFileSync(join(DOCS, 'icon.svg'), icon())
  console.error(`Wrote ${join(DOCS, 'icon.svg')}.`)
}
