/**
 * Makes text safe to print. Session names, prompts and folder names come from
 * transcripts, which can hold anything, including sequences that move the
 * cursor, set the window title or write to the clipboard. Control characters
 * and direction overrides become `?`. A newline is kept only when asked for.
 */
export function printable(text: string, keepNewlines = false): string {
  let safe = ''
  for (const character of text) {
    const code = character.codePointAt(0) as number
    if (code === 0x0a && keepNewlines) safe += character
    else if (code === 0x09 || code === 0x0a || code === 0x0d) safe += ' '
    else if (isControl(code)) safe += '?'
    else safe += character
  }
  return safe
}

function isControl(code: number): boolean {
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    // Marks and overrides that reorder text on screen.
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  )
}

/** Lines up rows in columns, two spaces apart. The last column is not padded. Cells are made printable. */
export function formatTable(rows: readonly (readonly string[])[]): string[] {
  const cells = rows.map((row) => row.map((cell) => printable(cell)))
  const widths: number[] = []
  for (const row of cells) {
    row.forEach((cell, column) => {
      widths[column] = Math.max(widths[column] ?? 0, cell.length)
    })
  }
  return cells.map((row) =>
    row
      .map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0)))
      .join('  ')
      .trimEnd(),
  )
}

/** Local date and time to the minute, such as `2026-12-05 13:05`. */
export function formatTime(time: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ` +
    `${pad(time.getHours())}:${pad(time.getMinutes())}`
  )
}

/** How long ago, in a few characters: `just now`, `12 min ago`, `3 h ago`, `5 d ago`, and a date after a month. */
export function timeAgo(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  if (days < 31) return `${days} d ago`
  return formatTime(new Date(then)).slice(0, 10)
}

/** Cuts text to `limit` characters from its start, with an ellipsis in front when something was cut. */
export function clipStart(text: string, limit: number): string {
  return text.length > limit ? `…${text.slice(text.length - limit + 1)}` : text
}

/** Cuts text to `limit` characters, with an ellipsis when something was cut. */
export function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}
