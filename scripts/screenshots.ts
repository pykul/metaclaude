// Draws the pictures in the README: the screens as they look in a terminal,
// written as SVG. They are not recordings. Each one is what a screen's own
// drawing code, `plugin/hooks/browser/core.ts`, gives for a made-up set of
// instances, so a picture cannot show something Metaclaude does not do. The
// first screen shows the package's version, and a test fails when the picture
// has another: draw them again on each release.
//
// One of them is half of a pair: `docs/first-screen.svg` stands beside the
// recording at the top of the README, so it is drawn in the recording's
// frame, which `scripts/demo/frame.ts` holds, and not as a window.
//
// usage: bun scripts/screenshots.ts     writes docs/*.svg

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  draw,
  EMPTY_MODEL,
  type Item,
  type Line,
  type Model,
  START,
  settle,
  type Ui,
} from '../plugin/hooks/browser/core.ts'
import { VERSION } from '../src/names.ts'
import { CLAUDE_CODE, FONT_SIZE, SIZE as PAIR_SIZE, PIXELS } from './demo/frame.ts'

const DOCS = resolve(import.meta.dir, '../docs')
const SIZE = { columns: 108, rows: 26 }
/**
 * The window of the README's first picture. It is smaller than the others, so
 * that its text is larger at the README's width and can still be read on a phone.
 */
export const ATTACH_SIZE = { columns: 84, rows: 24 }

/** A character in the pictures: how wide, and how tall with its line. The icon keeps this shape. */
export const CELL = 8.4
export const ROW = 19
const PAD = 14
export const BACKGROUND = '#1b1b1f'
export const TEXT = '#e4e4e7'
const DIM = '#8b8b94'
const COLORS: Record<string, string> = {
  cyan: '#5fd7ff',
  green: '#4eba65',
  yellow: '#ffc107',
  blue: '#7aa2f7',
  magenta: '#d183e8',
}

/**
 * The block characters the screens draw with, each as the parts of its cell
 * that are filled: left, top, width and height, as shares of the cell.
 */
const BLOCK_PARTS: Record<string, [number, number, number, number][]> = {
  '▔': [[0, 0, 1, 0.1]],
  '▀': [[0, 0, 1, 0.5]],
  '▄': [[0, 0.5, 1, 0.5]],
  '█': [[0, 0, 1, 1]],
  '▌': [[0, 0, 0.5, 1]],
  '▐': [[0.5, 0, 0.5, 1]],
  '▘': [[0, 0, 0.5, 0.5]],
  '▝': [[0.5, 0, 0.5, 0.5]],
  '▖': [[0, 0.5, 0.5, 0.5]],
  '▗': [[0.5, 0.5, 0.5, 0.5]],
  '▚': [
    [0, 0, 0.5, 0.5],
    [0.5, 0.5, 0.5, 0.5],
  ],
  '▞': [
    [0.5, 0, 0.5, 0.5],
    [0, 0.5, 0.5, 0.5],
  ],
  '▛': [
    [0, 0, 1, 0.5],
    [0, 0.5, 0.5, 0.5],
  ],
  '▜': [
    [0, 0, 1, 0.5],
    [0.5, 0.5, 0.5, 0.5],
  ],
  '▙': [
    [0, 0, 0.5, 0.5],
    [0, 0.5, 1, 0.5],
  ],
  '▟': [
    [0.5, 0, 0.5, 0.5],
    [0, 0.5, 1, 0.5],
  ],
  // The lines a rule and the box of a list are drawn with. As text, their
  // pieces would not meet from one row to the next: a font's line is shorter
  // than a row is high. The corners are drawn square.
  '─': [[0, 0.47, 1, 0.06]],
  '│': [[0.435, 0, 0.13, 1]],
  '╭': [
    [0.435, 0.47, 0.565, 0.06],
    [0.435, 0.47, 0.13, 0.53],
  ],
  '╮': [
    [0, 0.47, 0.565, 0.06],
    [0.435, 0.47, 0.13, 0.53],
  ],
  '╰': [
    [0.435, 0.47, 0.565, 0.06],
    [0.435, 0, 0.13, 0.53],
  ],
  '╯': [
    [0, 0.47, 0.565, 0.06],
    [0.435, 0, 0.13, 0.53],
  ],
}
/** The characters that are drawn as shapes, for a pattern: the blocks, and the lines of a box. */
const DRAWN = '▀-▟─│╭╮╰╯'
const WORDS = new RegExp(`[^\\s${DRAWN}]+(?: [^\\s${DRAWN}]+)*`, 'g')
const SHAPES = new RegExp(`([${DRAWN}])\\1*`, 'g')

const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/**
 * Text as the value of an attribute. A double quote in it would end the
 * value, and the file would no longer be XML: a browser that is handed the
 * file as a picture then draws nothing.
 */
const quoted = (text: string) => escaped(text).replaceAll('"', '&quot;')

/** How a screen is set into a picture. */
export interface Frame {
  /** A character: how wide, and how tall with its line. */
  cell: number
  row: number
  /** The size of the text, and how far under the top of its row a line of text stands. */
  font: number
  baseline: number
  /** The room beside the rows, above them and under them. */
  side: number
  above: number
  under: number
  /** Drawn as a window: a bar with three dots above the rows, and round corners. */
  window: boolean
}

/** The frame of the pictures: a window. */
const WINDOW: Frame = {
  cell: CELL,
  row: ROW,
  font: 14,
  baseline: 14,
  side: PAD,
  above: PAD + 26,
  under: PAD,
  window: true,
}

/**
 * The frame of the recording, for the picture that stands beside it. agg
 * draws a recording with one column of room on each side and half a row above
 * and below, with no bar and with square corners. A picture in this frame has
 * the recording's size in pixels, so at the same width the two are the same
 * height and their text is the same size.
 */
export const PAIR: Frame = {
  cell: PIXELS.width / (PAIR_SIZE.columns + 2),
  row: PIXELS.height / (PAIR_SIZE.rows + 1),
  font: FONT_SIZE,
  baseline: (PIXELS.height / (PAIR_SIZE.rows + 1)) * 0.74,
  side: PIXELS.width / (PAIR_SIZE.columns + 2),
  above: PIXELS.height / (PAIR_SIZE.rows + 1) / 2,
  under: PIXELS.height / (PAIR_SIZE.rows + 1) / 2,
  window: false,
}

/** A length as it is written: a whole number where it is one, two decimals at most. */
const px = (length: number) => String(Math.round(length * 100) / 100)

/** One screen as an SVG picture, `columns` characters wide. */
export function picture(
  lines: Line[],
  title: string,
  columns = SIZE.columns,
  frame: Frame = WINDOW,
): string {
  const { cell, row: tall } = frame
  const width = columns * cell + frame.side * 2
  const height = lines.length * tall + frame.above + frame.under
  const parts: string[] = []
  lines.forEach((line, row) => {
    let column = 0
    const y = frame.above + row * tall
    for (const part of line) {
      const x = frame.side + column * cell
      const color = part.dim ? DIM : (COLORS[part.color ?? ''] ?? part.color ?? TEXT)
      const length = part.text.length * cell
      if (part.inverse) {
        parts.push(
          `<rect x="${x.toFixed(1)}" y="${px(y)}" width="${length.toFixed(1)}" height="${px(tall)}" fill="${color}"/>`,
        )
      }
      const fill = part.inverse ? BACKGROUND : color
      // Each run of words is placed by its column and given its width in cells, so the
      // rows line up in any font, and no renderer gets to decide what a row of spaces is worth.
      for (const run of part.text.matchAll(WORDS)) {
        const at = x + run.index * cell
        parts.push(
          `<text x="${at.toFixed(1)}" y="${px(y + frame.baseline)}" textLength="${(run[0].length * cell).toFixed(1)}" lengthAdjust="spacingAndGlyphs" fill="${fill}"${part.bold ? ' font-weight="700"' : ''}>${escaped(run[0])}</text>`,
        )
      }
      // Block and line characters are drawn as the shapes they stand for: fonts disagree about them.
      for (const run of part.text.matchAll(SHAPES)) {
        const at = x + run.index * cell
        for (const [left, top, wide, high] of BLOCK_PARTS[run[1] as string] ?? []) {
          // A part as wide as its cell is one bar for the whole run. A narrower one repeats.
          const bars = wide === 1 ? [0] : Array.from({ length: run[0].length }, (_, n) => n)
          const across = wide === 1 ? run[0].length * cell : wide * cell
          for (const bar of bars) {
            parts.push(
              `<rect x="${(at + (bar + left) * cell).toFixed(1)}" y="${(y + top * tall).toFixed(1)}" width="${(across + 0.3).toFixed(1)}" height="${(high * tall + 0.3).toFixed(1)}" fill="${fill}"/>`,
            )
          }
        }
      }
      column += part.text.length
    }
  })
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(0)}" height="${px(height)}" viewBox="0 0 ${width.toFixed(0)} ${px(height)}" role="img" aria-label="${quoted(title)}">`,
    `<title>${escaped(title)}</title>`,
    ...(frame.window
      ? [
          `<rect width="100%" height="100%" rx="10" fill="${BACKGROUND}"/>`,
          '<circle cx="20" cy="18" r="5.5" fill="#ff5f57"/><circle cx="38" cy="18" r="5.5" fill="#febc2e"/><circle cx="56" cy="18" r="5.5" fill="#28c840"/>',
        ]
      : [`<rect width="100%" height="100%" fill="${BACKGROUND}"/>`]),
    `<g font-family="ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace" font-size="${frame.font}">`,
    ...parts,
    '</g>',
    '</svg>',
    '',
  ].join('\n')
}

const item = (
  instance: string,
  kind: string,
  name: string,
  label: string,
  more: Partial<Item> = {},
): Item => ({
  id: `${instance}/${kind}/${name}`,
  // As people write an item: a conversation by that word, with the start of its ID.
  display:
    kind === 'transcript'
      ? `${instance}/conversation/${name.slice(0, 8)}`
      : `${instance}/${kind}/${name}`,
  kind,
  instance,
  label,
  size: '4.2 KB',
  date: '2026-11-20',
  attached: false,
  pinned: false,
  useFor: '',
  ...more,
})

const IMPORTER = item(
  'work',
  'transcript',
  '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
  '3f2a91c4 Nightly import job fails on empty files',
  {
    size: '412 KB',
    attached: true,
    useFor: 'how the importer was fixed',
  },
)
const CONVENTIONS = item('work', 'memory', 'CLAUDE.md', 'CLAUDE.md (user instructions)', {
  size: '1.8 KB',
  attached: true,
  pinned: true,
})
const RELEASE = item(
  'work',
  'skill',
  'release-notes',
  'release-notes: Writes release notes from merged pull requests',
  { size: '2.1 KB' },
)

const MODEL: Model = {
  ...EMPTY_MODEL,
  instance: 'personal',
  attached: [CONVENTIONS, IMPORTER],
  instances: [
    {
      instance: 'personal',
      kinds: [
        { kind: 'memory', count: 9 },
        { kind: 'skill', count: 2 },
        { kind: 'transcript', count: 214 },
        { kind: 'summary', count: 1 },
      ],
    },
    {
      instance: 'work',
      kinds: [
        { kind: 'memory', count: 31 },
        { kind: 'skill', count: 6 },
        { kind: 'transcript', count: 620 },
        { kind: 'summary', count: 4 },
      ],
    },
  ],
  listings: {
    'k:work/transcript': {
      folders: [
        { path: ':recent', label: 'Recent, from every project', count: 20 },
        { path: 'p1', label: '~/work/billing-service', count: 148 },
        { path: 'p2', label: '~/work/importer', count: 96 },
        { path: 'p3', label: '~/work/mobile-app', count: 61 },
      ],
      items: [],
      total: 0,
    },
    'f:work/transcript/p2': {
      folders: [],
      items: [
        IMPORTER,
        item(
          'work',
          'transcript',
          '8c1d0b7e-0000-4000-8000-000000000001',
          '8c1d0b7e Move the importer to streaming reads',
          { size: '1.1 MB', date: '2026-11-18' },
        ),
        item(
          'work',
          'transcript',
          '51aa9e02-0000-4000-8000-000000000002',
          '51aa9e02 Why is the staging import slow?',
          {
            size: '238 KB',
            date: '2026-11-12',
            warning: 'Claude Code deletes it in about 6 days. Archive it to keep it.',
          },
        ),
      ],
      total: 96,
    },
    'k:work/skill': { folders: [], items: [RELEASE], total: 6 },
  },
}

function shot(name: string, title: string, ui: Ui, model: Model): void {
  const settled = settle(ui, model, SIZE).ui
  writeFileSync(join(DOCS, name), picture(draw(settled, model, SIZE), title))
}

/** The conversation the README's first picture is about to attach: the newest one of "work". */
const RETRIES = item(
  'work',
  'transcript',
  'a17c3e55-2b4d-4c6e-9f80-1a2b3c4d5e6f',
  'a17c3e55 Retry budget for the flaky CI tests',
  { size: '184 KB', date: '2026-11-21' },
)

export const ATTACH_TITLE =
  'The Metaclaude library inside a session of the instance personal. At the top, what is attached to this session, both from the instance work: a pinned memory file, marked with a filled circle, and a conversation attached for this session only, marked with an open circle. Below, the tree of work with its memory files, skills and conversations. The list of actions is open on a conversation that is not attached, with the pointer on "Attach to this session" and "Pin: attach it in every session" under it.'

/**
 * The README's first picture, as rows of text: what Metaclaude is for. The
 * library inside a session of "personal", with a pinned memory file and a
 * conversation of "work" attached, and the list of actions open on another
 * conversation of "work", as Enter gives it, with the pointer on "Attach to
 * this session".
 *
 * The list sits over the lower rows of the tree. The made-up data is shaped
 * so that the conversation it is about is the last row above it, and nothing
 * shows under it.
 */
export function attachLines(): Line[] {
  const recent = 'f:work/transcript/:recent'
  const model: Model = {
    ...MODEL,
    listings: {
      'k:work/transcript': MODEL.listings['k:work/transcript'] as Model['listings'][string],
      // Newest first: the one about to be attached, then the one that is attached already.
      [recent]: {
        folders: [],
        items: [
          RETRIES,
          IMPORTER,
          ...(MODEL.listings['f:work/transcript/p2']?.items.slice(1) ?? []),
        ],
        total: 20,
      },
    },
  }
  const ui: Ui = {
    ...START,
    started: true,
    open: ['g:attached', 'i:work', 'k:work/transcript', recent],
    cursor: `a:${RETRIES.id}@${recent}`,
    // Enter was pressed on it, and the down arrow once: past "Read it", on "Attach to this session".
    menu: { id: RETRIES.id, at: 1, ask: null, text: '' },
  }
  return draw(settle(ui, model, ATTACH_SIZE).ui, model, ATTACH_SIZE)
}

/** The README's first picture: `docs/attach.svg`. */
export function attachPicture(): string {
  return picture(attachLines(), ATTACH_TITLE, ATTACH_SIZE.columns)
}

/** A line of terminal output with its color codes, as the spans a picture is drawn from. */
export function fromAnsi(text: string): Line {
  const line: Line = []
  let style: { color?: string; bold?: boolean; dim?: boolean; inverse?: boolean } = {}
  // biome-ignore lint/suspicious/noControlCharactersInRegex: an escape sequence starts with the escape character
  const parts = text.split(/\u001B\[([0-9;]*)m/)
  parts.forEach((part, index) => {
    if (index % 2 === 0) {
      if (part) line.push({ text: part, ...style })
      return
    }
    const codes = part.split(';').map(Number)
    for (let at = 0; at < codes.length; at++) {
      const code = codes[at] ?? 0
      if (code === 0) style = {}
      else if (code === 1) style = { ...style, bold: true }
      else if (code === 2) style = { ...style, dim: true }
      else if (code === 7) style = { ...style, inverse: true }
      else if (code === 22) style = { ...style, bold: false, dim: false }
      else if (code === 27) style = { ...style, inverse: false }
      else if (code === 39) style = { ...style, color: undefined as never }
      else if (code === 38 && codes[at + 1] === 2) {
        const [red, green, blue] = [codes[at + 2] ?? 0, codes[at + 3] ?? 0, codes[at + 4] ?? 0]
        style = { ...style, color: `rgb(${red},${green},${blue})` }
        at += 4
      }
    }
  })
  return line.map(({ text: piece, color, bold, dim, inverse }) => ({
    text: piece,
    ...(color ? { color } : {}),
    ...(bold ? { bold } : {}),
    ...(dim ? { dim } : {}),
    ...(inverse ? { inverse } : {}),
  }))
}

/** A made-up instance of the launcher's pictures. Its folder is under a home that names nobody. */
const made = (name: string, folder: string, defaultFlags: string[] = [], isolated = false) => ({
  name,
  configDir: `/home/you/${folder}`,
  env: {},
  passEnv: [],
  defaultFlags,
  ...(isolated ? { isolated } : {}),
})

/**
 * Opens the launcher's first screen for made-up instances, the first of them
 * the default, with `pinned` items pinned. Every login is one with claude.ai,
 * but that of an instance named "bedrock".
 */
async function openLauncher(instances: ReturnType<typeof made>[], pinned: number) {
  const { createElement } = await import('react')
  const { render } = await import('ink-testing-library')
  const { InstancesApp } = await import('../src/ui/InstancesApp.tsx')
  const { pickPalette } = await import('../src/ui/theme.ts')
  const { emptyConfig } = await import('../src/instances/config.ts')
  const { startableOf } = await import('../src/launch/start.ts')
  const config = {
    ...emptyConfig(),
    instances,
    defaultInstance: instances[0]?.name ?? '',
  }
  const never = () => {
    throw new Error('not in a picture')
  }
  const screen = render(
    createElement(InstancesApp, {
      services: {
        env: { HOME: '/home/you' },
        version: VERSION,
        palette: pickPalette({}),
        loadConfig: () => config,
        addInstance: never,
        credential: async (instance: { name: string }) => ({
          state: 'known' as const,
          loggedIn: true,
          authMethod: instance.name === 'bedrock' ? 'third_party' : 'claude.ai',
          apiProvider: instance.name === 'bedrock' ? 'bedrock' : 'firstParty',
        }),
        claudeVersion: async () => CLAUDE_CODE,
        discover: () => [],
        suggest: never,
        resolveFolder: never,
        browser: { tree: never, children: never, read: never, search: never, act: never },
        renameInstance: never,
        setDefaultInstance: never,
        setDefaultFlags: never,
        removeInstance: never,
        setSharing: never,
        warnings: () => [],
        notice: null,
        folderExists: () => true,
        now: () => new Date(),
        pinned: async () => pinned,
        // The sessions of "work": the long one of the other pictures, and two more.
        sessions: async () => ({
          rows: [
            ['3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b', 'Nightly import job fails on empty files', 3],
            ['8c1d0b7e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', 'Move the importer to streaming reads', 50],
            ['51aa9e02-9f8e-4d7c-8b6a-5f4e3d2c1b0a', 'Why is the staging import slow?', 190],
          ].map(([sessionId, label, minutes]) => ({
            sessionId: sessionId as string,
            instance: 'work',
            label: label as string,
            folder: '~/work/importer',
            folderGone: false,
            branch: 'main',
            size: 412_000,
            lastActive: Date.now() - (minutes as number) * 60_000,
          })),
          next: null,
        }),
        incognitoCredential: never,
        resumable: never,
        // The real rule for which instances are offered, over the made-up ones.
        startable: async (id: string) => {
          const [instance = '', , name = ''] = id.split('/')
          return startableOf(
            config,
            {
              ref: { instance, kind: 'transcript', name },
              label: 'Nightly import job fails on empty files',
              path: '',
              size: 0,
              modified: 0,
            },
            { ran: '/home/you/work/importer' },
            () => true,
            '/home/you',
          )
        },
      },
      launchArgs: [],
      // As `mclaude` alone opens it: choosing an instance opens its page.
      home: {},
      onDone: () => {},
    }),
  )
  const settled = () => new Promise((done) => setTimeout(done, 300))
  const lines = () => (screen.lastFrame() ?? '').split('\n').map(fromAnsi)
  await settled()
  return { screen, settled, lines }
}

/**
 * The first screen, the page of one instance, and the question that starts a
 * new session with a conversation attached, as the launcher draws them for
 * three made-up instances.
 */
async function launcherLines(): Promise<{ home: Line[]; instance: Line[]; start: Line[] }> {
  const { screen, settled, lines } = await openLauncher(
    [
      made('personal', '.claude'),
      made('work', '.claude-work', ['--dangerously-skip-permissions']),
      made('bedrock', '.claude-bedrock', [], true),
    ],
    3,
  )
  const first = lines()
  // The second instance, opened with its number.
  screen.stdin.write('2')
  await settled()
  const page = lines()
  // "Resume a session", the right arrow on the first one, and its second row.
  screen.stdin.write('2')
  await settled()
  screen.stdin.write('\u001B[C')
  await settled()
  screen.stdin.write('2')
  await settled()
  const start = lines()
  screen.unmount()
  return { home: first, instance: page, start }
}

export const FIRST_TITLE =
  'The first screen of Metaclaude: two instances to choose from, work and personal, each with its login and its folder, then the library with one item pinned for every session, and the rows that add and find instances.'

/**
 * The first screen beside the recording, as rows of text: what `mclaude`
 * opens, in the recording's window of 90 by 32 and for the recording's
 * made-up world. The instances are "work" and "personal" in that order, with
 * "work" the default and started on the small model, and one item is pinned.
 * One thing differs: the recording's instances use a key, and these show a
 * login each, which is what an instance has as a rule.
 */
export async function firstLines(): Promise<Line[]> {
  const { screen, settled, lines } = await openLauncher(
    [made('work', '.claude-work', ['--model', 'haiku']), made('personal', '.claude-personal')],
    1,
  )
  // The window of the recording. Ink reads the size again when the terminal says it has changed.
  Object.defineProperty(screen.stdout, 'columns', { value: PAIR_SIZE.columns })
  Object.defineProperty(screen.stdout, 'rows', { value: PAIR_SIZE.rows })
  screen.stdout.emit('resize')
  await settled()
  const drawn = lines()
  screen.unmount()
  if (drawn.length > PAIR_SIZE.rows) {
    throw new Error(
      `The first screen takes ${drawn.length} rows, and the window has ${PAIR_SIZE.rows}.`,
    )
  }
  // A screen that ends above the last row leaves the rest of the window empty.
  return [...drawn, ...Array.from({ length: PAIR_SIZE.rows - drawn.length }, (): Line => [])]
}

/** Each row of a screen as the words on it: what is drawn as a shape is left out. */
export function wordsOf(lines: Line[]): string[] {
  const shape = new RegExp(`[${DRAWN}]`, 'g')
  return lines.map((line) =>
    line
      .map((part) => part.text)
      .join('')
      .replace(shape, ' ')
      .trimEnd(),
  )
}

/** The first screen beside the recording: `docs/first-screen.svg`. */
export async function firstPicture(): Promise<string> {
  return picture(await firstLines(), FIRST_TITLE, PAIR_SIZE.columns, PAIR)
}

if (import.meta.main) {
  // Ink colors what it draws only for a terminal that takes color, which a script's output is not.
  // It is set here, before Ink is loaded, and not where a test would set it for every other test.
  process.env.FORCE_COLOR = '3'
  mkdirSync(DOCS, { recursive: true })
  writeFileSync(join(DOCS, 'attach.svg'), attachPicture())
  shot(
    'library.svg',
    'The Metaclaude library: a tree of instances with their memory files, skills and conversations',
    {
      ...START,
      started: true,
      open: ['g:attached', 'i:work', 'k:work/transcript', 'f:work/transcript/p2', 'k:work/skill'],
      cursor: `a:${IMPORTER.id}@f:work/transcript/p2`,
    },
    MODEL,
  )
  const found = {
    ...IMPORTER,
    attached: false,
    match: '…the importer skips empty files now, and logs the name of each one it skipped…',
  }
  shot(
    'search.svg',
    'Searching by typing: results from every instance with the words around each match',
    { ...START, started: true, query: 'empty files' },
    {
      ...MODEL,
      results: {
        query: 'empty files',
        busy: false,
        note: '',
        groups: [
          {
            instance: 'work',
            kind: 'memory',
            more: false,
            items: [
              item('work', 'memory', 'rules/importer.md', 'rules/importer.md', {
                size: '640 B',
                match: '…never fail a whole run on empty files: skip them and report the count…',
              }),
            ],
          },
          {
            instance: 'work',
            kind: 'transcript',
            more: false,
            items: [
              found,
              item(
                'work',
                'transcript',
                '51aa9e02-0000-4000-8000-000000000002',
                '51aa9e02 Why is the staging import slow?',
                {
                  size: '238 KB',
                  date: '2026-11-12',
                  match: '…half of the time goes to opening empty files one by one…',
                },
              ),
            ],
          },
          {
            instance: 'personal',
            kind: 'transcript',
            more: false,
            items: [
              item(
                'personal',
                'transcript',
                'a04c77d1-0000-4000-8000-000000000003',
                'a04c77d1 Shell script to tidy downloads',
                {
                  size: '57 KB',
                  date: '2026-10-30',
                  match:
                    '…find . -type f -empty lists the empty files, add -delete to remove them…',
                },
              ),
            ],
          },
        ],
      },
    },
  )
  const text = [
    '# Conversation 3f2a91c4: Nightly import job fails on empty files',
    '- instance: work',
    '- folder: ~/work/importer',
    '',
    '## 2026-11-20 09:00 user',
    'Why does the nightly import job fail on empty files?',
    '',
    '## 2026-11-20 09:00 assistant',
    'The parser reads the header row first, and an empty file has none, so it raises before the job can skip the file.',
    '> tool: Read ~/work/importer/import.py',
    '',
    '## 2026-11-20 09:05 user',
    'Skip them, then, and add a test for the empty file case.',
    '',
    '## 2026-11-20 09:07 assistant',
    'Done. The importer skips empty files now, and logs the name of each one it skipped. The test feeds it an empty file and a normal one and checks that only the normal one is imported.',
    '> tool: Edit ~/work/importer/import.py',
    '> tool: Bash pytest tests/test_import.py',
  ]
  shot(
    'reader.svg',
    'Reading a conversation, with the text that was searched for highlighted',
    { ...START, started: true, reader: { id: IMPORTER.id, top: 0, find: 'empty file', hit: 0 } },
    {
      ...MODEL,
      reading: {
        id: IMPORTER.id,
        title: IMPORTER.label,
        meta: 'work · conversations · 412 KB · 2026-11-20',
        from: 0,
        lines: text,
        total: text.length,
        find: 'empty file',
        matches: [0, 5, 8, 12, 15],
      },
    },
  )
  const launcher = await launcherLines()
  writeFileSync(
    join(DOCS, 'home.svg'),
    picture(launcher.home, 'The first screen of Metaclaude: the instances, and the tools'),
  )
  writeFileSync(
    join(DOCS, 'instance.svg'),
    picture(
      launcher.instance,
      'The page of one instance: a new session, resume, incognito, and its settings',
    ),
  )
  writeFileSync(
    join(DOCS, 'start.svg'),
    picture(
      launcher.start,
      'A new session with a conversation attached: the question which instance to start it in',
    ),
  )
  writeFileSync(join(DOCS, 'first-screen.svg'), await firstPicture())
  console.error(
    `Wrote attach.svg, first-screen.svg, home.svg, instance.svg, start.svg, library.svg, search.svg and reader.svg to ${DOCS}.`,
  )
}
