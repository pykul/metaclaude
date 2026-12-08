// Metaclaude's mark: a blocky M. It is kept once, as cells, and drawn two
// ways from them: as block characters at the top of the screens, and as the
// SVG icon that `scripts/icon.ts` writes.

/** The M, one character for each cell: 10 across and 6 down. */
export const LOGO_CELLS = [
  'XXX....XXX',
  'XXXX..XXXX',
  'XXXXXXXXXX',
  'XX.XXXX.XX',
  'XX..XX..XX',
  'XX......XX',
] as const

/** The mark's colors, from its top to its bottom. */
export const LOGO_COLORS = ['#ff9a4d', '#f4638f', '#a06bff'] as const

/** A block character for every two-by-two group of cells, by which of the four are filled. */
const BLOCKS: Record<string, string> = {
  '0000': ' ',
  '1000': '▘',
  '0100': '▝',
  '0010': '▖',
  '0001': '▗',
  '1100': '▀',
  '0011': '▄',
  '1010': '▌',
  '0101': '▐',
  '1001': '▚',
  '0110': '▞',
  '1110': '▛',
  '1101': '▜',
  '1011': '▙',
  '0111': '▟',
  '1111': '█',
}

/** The mark as rows of block characters: five across and three down. */
export function logoRows(cells: readonly string[] = LOGO_CELLS): string[] {
  const rows: string[] = []
  for (let y = 0; y < cells.length; y += 2) {
    let row = ''
    for (let x = 0; x < (cells[y] ?? '').length; x += 2) {
      const filled = (dx: number, dy: number) => (cells[y + dy]?.[x + dx] === 'X' ? '1' : '0')
      row += BLOCKS[`${filled(0, 0)}${filled(1, 0)}${filled(0, 1)}${filled(1, 1)}`] ?? ' '
    }
    rows.push(row)
  }
  return rows
}
