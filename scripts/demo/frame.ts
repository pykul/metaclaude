// The frame that the two pictures at the top of the README share: the
// recording, `docs/demo.gif`, and the first screen beside it,
// `docs/first-screen.svg`. They are shown as a pair, so they have the same
// window, the same size in pixels and the same width on the page.
//
// The numbers start from agg, which draws the recording. It takes a font
// size in whole pixels, puts one column of room on each side of the window
// and half a row above and below, and rounds the result:
//
//   width  = (columns + 2) x the font's advance x the font size
//   height = (rows + 1) x the font size x the line height
//
// https://docs.asciinema.org/manual/agg/usage/
//
// With DejaVu Sans Mono, whose advance is 0.602 of its size, font size 13
// gives a width of 720. That is the one size near the README's width at which
// the recording is exactly twice as wide as it is shown, so a screen with two
// pixels to a point shows it pixel for pixel. 14 gives 775 and 15 gives 831,
// both odd, and 831 is too wide for two in a row.
//
// The window has 32 rows. Claude Code runs the search in the background and
// writes about ten lines of its own while it waits. In a window of 26 rows
// those lines pushed the question off before the answer was whole, in each of
// ten takes. In 32 the last frame holds the question, the answer and its source.
//
// The picture is drawn to the same numbers by `scripts/screenshots.ts`, and
// tests hold both files and the README to them.

/** The window of the recording, and of the first screen beside it. */
export const SIZE = { columns: 90, rows: 32 }

/** What agg is asked for. */
export const FONT_SIZE = 13
export const LINE_HEIGHT = 1.3
/** The font agg draws with. Another one has another advance, and gives another width. */
export const FONT_FAMILY = 'DejaVu Sans Mono'

/** What agg draws at that size, in pixels. Each of the pair has this size. */
export const PIXELS = { width: 720, height: 558 }

/**
 * The width each of the pair has in the README: half of what it is drawn at.
 * Only the width is set there, so the height follows and neither is ever
 * stretched.
 */
export const SHOWN_WIDTH = PIXELS.width / 2

/**
 * The Claude Code the recording was made with. The first screen names it, so
 * the picture beside the recording says the same. The script refuses to
 * record with another one: change this, and draw the pictures again.
 */
export const CLAUDE_CODE = '2.1.339'
