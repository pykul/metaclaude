import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'mclaude',
  component: 'Pane',
  requestId: 'mclaude',
  props: {
    title: 'mclaude',
    isFocused: true,
    bodyColumns: 80,
    placement: 'full',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const BAND = {
  plugin: 'mclaude',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 4,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 4 },
    view: {},
  },
} as const

const FULL_ID = '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b'

/** The place under the prompt, where the row stands. `text` is the person's own status line. */
const LINE = {
  plugin: 'mclaude',
  component: 'StatusLine',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 100 },
} as const

const TRANSCRIPT = {
  id: 'work/transcript/3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
  display: 'work/conversation/3f2a91c4',
  kind: 'transcript',
  instance: 'work',
  label: '3f2a91c4 Nightly import job fails',
  size: '5.0 KB',
  date: '2026-11-20',
  attached: false,
  pinned: false,
  useFor: '',
  warning: 'Claude Code deletes it in about 3 days. Archive it to keep it.',
}
const SKILL = {
  id: 'work/skill/release-notes',
  display: 'work/skill/release-notes',
  kind: 'skill',
  instance: 'work',
  label: 'release-notes: Writes release notes',
  size: '250 B',
  date: '2026-12-01',
  attached: true,
  pinned: true,
  useFor: '',
}

/** The `on` a test body receives, which registers what stands in for the engine. */
type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[1]
type Test$ = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>[0]

// The test runner has timers. A mod's own types have none, since a mod uses `$.clock`.
declare function setTimeout(run: () => void, ms: number): unknown

/** Lets what the mod started without waiting for it run. */
const pause = () => new Promise<void>((done) => setTimeout(done, 10))

const holds = (memory: number, skill: number, transcript: number, summary: number) => [
  { kind: 'memory', count: memory },
  { kind: 'skill', count: skill },
  { kind: 'transcript', count: transcript },
  { kind: 'summary', count: summary },
]

/** The session's own instance, which holds nothing, and one that shares with it. */
const INSTANCES = [
  { instance: 'bedrock', kinds: holds(0, 0, 0, 0) },
  { instance: 'work', kinds: holds(2, 1, 1, 0) },
]

const FILE_LINES = [
  '# Conversation 3f2a91c4: Nightly import job fails',
  '',
  '## 2026-11-20 09:00 user',
  'Why does the importer fail on empty files?',
  '## 2026-11-20 09:01 assistant',
  'The importer skips empty files now.',
]

/**
 * Stands in for the engine and for the mclaude binary. Every run of the
 * binary is noted, and answered by its first word after `internal`.
 */
function world(
  on: TestOn,
  options: {
    env?: Record<string, string>
    incognito?: boolean
    refuseNotes?: boolean
    refuseModel?: boolean
    /** What the instances hold, when not the usual two. */
    instances?: unknown
    /** What a node's children are, when not the one conversation or the one skill. */
    children?: unknown
    /** Makes the full view fail. */
    viewError?: string
    /** Hears each timer the mod sets, when it goes off. */
    onTimer?: () => void
    /** The places where the mclaude program is, for a session that was not started by it. All, when left out. */
    programs?: string[]
    /** The session's ID now, when a test changes it as /clear does. */
    sessionId?: () => string
    /** What is attached at the start, when not the one skill. */
    attached?: (typeof SKILL)[]
  } = {},
) {
  const env: Record<string, string> = options.env ?? {
    MCLAUDE_LAUNCH: '0123456789abcdef',
    MCLAUDE_BIN: '/opt/mclaude',
  }
  const runs: { argv: string[]; stdin?: string }[] = []
  const notes: string[] = []
  const registered: string[] = []
  const opened: string[] = []
  let attached = options.attached ?? [SKILL]
  const state = () => ({
    instance: 'bedrock',
    incognito: options.incognito ?? false,
    attached,
    index: `[Metaclaude] current list with ${attached.length} attached`,
    notes: [],
  })

  on('env.get', (_, e) => ({ value: env[e.name] }))
  // What a session without a launcher names itself by.
  on('session.id', () => ({
    value: options.sessionId?.() ?? '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
  }))
  on('session.cwd', () => ({ value: '/work' }))
  on('command.register', (_, e) => {
    registered.push(e.name)

    return { value: { command: e.name } }
  })
  on('ui.open', (_, e) => {
    opened.push(`${e.id} ${e.placement ?? 'dock'}`)

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.append', (_, e, next) => {
    if (options.refuseNotes) return { deny: 'not here' }
    const block = e.message.content[0]
    notes.push(block && 'text' in block ? String(block.text) : '')

    return next(e)
  })
  // A timer goes off after a moment: long enough for the next key to arrive first.
  on('clock.after', async (_, e) => {
    await new Promise<void>((done) => setTimeout(done, Math.min(e.ms, 60)))
    options.onTimer?.()

    return { value: undefined }
  })
  // Only the fields the mod reads are given, so the answers are not typed in full.
  on('model.complete', () => {
    if (options.refuseModel) throw new Error('this model is blocked')

    return { value: { isAnswered: true, text: 'The importer was fixed.', model: 'haiku' } as never }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    const stdin = e.init?.stdin
    // The mod looks for the program by asking each place for its version.
    if (argv[1] === '--version') {
      if (options.programs && !options.programs.includes(argv[0] ?? '')) {
        return { value: { exitCode: 127, stdout: '', stderr: 'not found' } as never }
      }
      return { value: { exitCode: 0, stdout: 'mclaude 0.2.0', stderr: '' } as never }
    }
    runs.push(stdin === undefined ? { argv } : { argv, stdin })
    const action = argv[2]
    const flag = (name: string) => (argv.includes(name) ? (argv[argv.indexOf(name) + 1] ?? '') : '')
    let answer: unknown = state()
    if (action === 'view') {
      answer = options.viewError
        ? { error: options.viewError }
        : { ...state(), instances: options.instances ?? INSTANCES }
    }
    if (action === 'children') {
      const kind = flag('--kind')
      const items = kind === 'transcript' ? [TRANSCRIPT] : kind === 'skill' ? [SKILL] : []
      answer = options.children ?? { folders: [], items, total: items.length }
    }
    if (action === 'read') {
      const find = flag('--find')
      answer = {
        id: argv[3],
        title: TRANSCRIPT.label,
        meta: 'work · conversations · 5.0 KB',
        from: 0,
        lines: FILE_LINES,
        total: FILE_LINES.length,
        find,
        matches: find ? [3, 5] : [],
      }
    }
    if (action === 'search') {
      const found = { ...TRANSCRIPT, match: '…the importer skips empty files now…' }
      answer = {
        groups:
          flag('--kind') === 'transcript'
            ? [{ instance: 'work', kind: 'transcript', items: [found], more: false }]
            : [],
        note: '',
      }
    }
    if (action === 'attach') {
      attached = [...attached, { ...TRANSCRIPT, attached: true, useFor: flag('--use-for') }]
      answer = state()
    }
    if (action === 'archive') answer = { path: '/archive/x.jsonl' }
    if (action === 'compact-request')
      answer = { system: 'Summarize.', prompt: 'The conversation: ...' }
    if (action === 'save-summary') {
      answer = { id: `work/summary/${FULL_ID}`, display: 'work/summary/3f2a91c4' }
    }
    if (action === 'attach' && argv[3] === 'work/memory/CLAUDE.md') {
      answer = {
        ...state(),
        memo: '[Metaclaude] Attached to this session: the notes',
        also: 'with the 2 memory files it links to',
      }
    }
    if (action === 'attach' && argv[3] === 'work/skill/second') {
      answer = { ...state(), reloadSkills: true }
    }
    if (action === 'compact-request' && options.refuseModel) answer = { system: 'S', prompt: 'P' }
    if (action === 'detach' && argv[3] === 'work/skill/missing') answer = { error: 'No such item.' }

    return { value: { exitCode: 0, stdout: JSON.stringify(answer), stderr: '' } as never }
  })

  return { runs, notes, registered, opened }
}

const COMMAND = {
  command: 'mclaude',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 120 },
} as const

/** Runs /mclaude and mounts the pane, in which the browser draws itself. */
async function openBrowser($: Test$) {
  const answer = await $.command.run({ ...COMMAND, args: '' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  return { answer, ui }
}

type Browser = Awaited<ReturnType<typeof openBrowser>>['ui']

/** Waits until the browser shows a piece of text. A row is drawn as several pieces. */
async function shows(ui: Browser, text: string | RegExp): Promise<boolean> {
  for (let turn = 0; turn < 150; turn++) {
    if ((await ui.find({ type: 'Text', text, in: 'browser' })) !== undefined) return true
    await pause()
    // The browser posts again what was not taken yet, on a timer of its own.
    await ui.advance(50)
  }
  return false
}

async function keys(ui: Browser, ...names: string[]): Promise<void> {
  for (const key of names) {
    await ui.key({ key })
    await pause()
  }
}

/** Opens the browser and goes to the one conversation of the instance `work`. */
async function onConversation($: Test$) {
  const { ui } = await openBrowser($)
  await shows(ui, 'work')
  // Attached, its one skill, bedrock and its four kinds, then work.
  await keys(ui, 'down', 'down', 'down', 'down', 'down', 'down', 'down', 'right')
  await shows(ui, 'Conversations')
  // Memory files, Skills, Conversations.
  await keys(ui, 'down', 'down', 'down', 'right')
  await shows(ui, TRANSCRIPT.label)
  await keys(ui, 'down')
  return ui
}

test('at session start it adds /mclaude, reports that the mod loads, and draws the row', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect(seen.registered).toEqual(['mclaude'])
  expect(seen.runs[0]?.argv).toEqual([
    '/opt/mclaude',
    'internal',
    'mod-loaded',
    '--launch',
    '0123456789abcdef',
  ])

  // The row stands under the prompt: what this is, which instance, what is attached, and the way in.
  const ui = await $.ui.mount({ ...LINE, surface: 'terminal' })
  for (const piece of [
    /^Metaclaude$/,
    /^instance$/,
    /^bedrock$/,
    /^1 attached: release-notes$/,
    /^\/mclaude$/,
    /^opens the library$/,
  ]) {
    expect(await ui.find({ type: 'Text', text: piece })).toBeDefined()
  }
  expect(await ui.find({ type: 'Text', text: /incognito/ })).toBeUndefined()
  await ui.unmount()
  // And then not above it as well.
  const above = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await above.find({ type: 'Text', text: /^Metaclaude$/ })).toBeUndefined()
  await above.unmount()
})

test("the row gives way: the last words first in a narrow window, and the place to a status line of the person's own", async ($, on) => {
  world(on)
  on('ui.render', { component: 'StatusLine' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return Text({ children: [e.props.text ?? ''] })
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // "Metaclaude · instance bedrock · 1 attached: release-notes" is 55 wide.
  const narrow = await $.ui.mount({
    ...LINE,
    props: { ...LINE.props, columns: 70 },
    surface: 'terminal',
  })
  expect(await narrow.find({ type: 'Text', text: /^\/mclaude$/ })).toBeDefined()
  expect(await narrow.find({ type: 'Text', text: /^opens the library$/ })).toBeUndefined()
  await narrow.unmount()
  const narrower = await $.ui.mount({
    ...LINE,
    props: { ...LINE.props, columns: 58 },
    surface: 'terminal',
  })
  expect(await narrower.find({ type: 'Text', text: /^bedrock$/ })).toBeDefined()
  expect(await narrower.find({ type: 'Text', text: /^\/mclaude$/ })).toBeUndefined()
  await narrower.unmount()

  // Their own status line stays, under the row. With one row to spare, it has that row.
  const both = await $.ui.mount({
    ...LINE,
    props: { ...LINE.props, text: 'main · 3 files changed' },
    surface: 'terminal',
  })
  expect(await both.find({ type: 'Text', text: /^Metaclaude$/ })).toBeDefined()
  expect(await both.find({ type: 'Text', text: /^main · 3 files changed$/ })).toBeDefined()
  await both.unmount()
  const one = await $.ui.mount({
    ...LINE,
    props: { ...LINE.props, text: 'main · 3 files changed', maxRows: 1 },
    surface: 'terminal',
  })
  expect(await one.find({ type: 'Text', text: /^main · 3 files changed$/ })).toBeDefined()
  expect(await one.find({ type: 'Text', text: /^Metaclaude$/ })).toBeUndefined()
  await one.unmount()
  // With no place under the prompt, the row stands above it.
  const above = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await above.find({ type: 'Text', text: /^Metaclaude$/ })).toBeDefined()
  await above.unmount()
})

/** The row as it is drawn at a width: its words on one line, a space between two of them. */
async function rowAt($: Test$, columns: number): Promise<string> {
  const ui = await $.ui.mount({
    ...LINE,
    props: { ...LINE.props, columns },
    surface: 'terminal',
  })
  const row = (await ui.findAll({ type: 'Text' })).map((element) => element.text).join(' ')
  await ui.unmount()
  return row
}

const PINNED_FILE = {
  ...SKILL,
  id: 'work/memory/rules/importer-conventions.md',
  display: 'work/memory/rules/importer-conventions.md',
  kind: 'memory',
  label: 'rules/importer-conventions.md',
}
const LONG_NAME = {
  ...TRANSCRIPT,
  attached: true,
  label: '3f2a91c4 Nightly import job fails on empty files',
}

test('the row stays one line: what is attached is shortened to the width the row really has', async ($, on) => {
  world(on, { attached: [PINNED_FILE, LONG_NAME] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // With all the room: both names, each cut at 28 characters, and the way in. That is 131 wide.
  const whole =
    'Metaclaude · instance bedrock · 2 attached: rules/importer-conventions.…, 3f2a91c4 Nightly import job…'
  expect(await rowAt($, 131)).toBe(`${whole} · /mclaude opens the library`)
  // The way in goes first, in two steps. The row takes all the width it is told: no column is held back.
  expect(await rowAt($, 130)).toBe(`${whole} · /mclaude`)
  expect(await rowAt($, 113)).toBe(`${whole} · /mclaude`)
  expect(await rowAt($, 112)).toBe(whole)
  expect(await rowAt($, 102)).toBe(whole)

  // One column less, and a name gives a character: a row one character too wide breaks in two.
  expect(await rowAt($, 101)).toBe(
    'Metaclaude · instance bedrock · 2 attached: rules/importer-conventions…, 3f2a91c4 Nightly import job…',
  )
  // A window of 90 columns gives the row 86: the two names share what is left.
  expect(await rowAt($, 86)).toBe(
    'Metaclaude · instance bedrock · 2 attached: rules/importer-conv…, 3f2a91c4 Nightly im…',
  )
  // Names of a few letters say nothing: then one name and how many more, and then the count alone.
  expect(await rowAt($, 60)).toBe('Metaclaude · instance bedrock · 2 attached: rules/import… +1')
  expect(await rowAt($, 52)).toBe('Metaclaude · instance bedrock · 2 attached')
  expect(await rowAt($, 42)).toBe('Metaclaude · instance bedrock · 2 attached')

  // At every width down to that, the row is no wider than the width it has.
  for (let columns = 140; columns >= 42; columns--) {
    const row = await rowAt($, columns)
    expect({ columns, fits: row.length <= columns }).toEqual({ columns, fits: true })
    expect(row).toStartWith('Metaclaude · instance bedrock · 2 attached')
  }
})

test('a short name leaves the room it does not need to a long one, and nothing attached is the first to go', async ($, on) => {
  world(on, { attached: [SKILL, LONG_NAME] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect(await rowAt($, 87)).toBe(
    'Metaclaude · instance bedrock · 2 attached: release-notes, 3f2a91c4 Nightly import job…',
  )
  // The skill's name is whole, and the conversation's has the rest.
  expect(await rowAt($, 80)).toBe(
    'Metaclaude · instance bedrock · 2 attached: release-notes, 3f2a91c4 Nightly imp…',
  )
  // With no place under the prompt, the row stands above it. That band is told the cells its
  // tree is laid out in, and the row fits those in the same way.
  const taken = await $.ui.mount({
    ...LINE,
    props: { ...LINE.props, text: 'main · 3 files changed', maxRows: 1 },
    surface: 'terminal',
  })
  await taken.unmount()
  const above = await $.ui.mount({
    ...BAND,
    props: { ...BAND.props, bodyColumns: 80 },
    surface: 'terminal',
  })
  const row = (await above.findAll({ type: 'Text' })).map((element) => element.text).join(' ')
  expect(row).toBe(
    'Metaclaude · instance bedrock · 2 attached: release-notes, 3f2a91c4 Nightly imp…',
  )
  await above.unmount()
})

test('with nothing attached and no room to say so, the row leaves that out', async ($, on) => {
  world(on, { attached: [] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect(await rowAt($, 100)).toBe(
    'Metaclaude · instance bedrock · nothing attached · /mclaude opens the library',
  )
  expect(await rowAt($, 48)).toBe('Metaclaude · instance bedrock · nothing attached')
  expect(await rowAt($, 47)).toBe('Metaclaude · instance bedrock')
})

test('an incognito session is marked in the row', async ($, on) => {
  world(on, { incognito: true })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...LINE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^incognito$/ })).toBeDefined()
  await ui.unmount()
})

test('without a launcher, where the user installed the plugin, the program is found and asked by the session', async ($, on) => {
  // Plain `claude`: no launch and no program in the environment. The program is where the installer puts it.
  const seen = world(on, {
    env: { HOME: '/home/someone' },
    programs: ['/home/someone/.local/bin/mclaude'],
  })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 10 && seen.runs.length === 0; turn++) await pause()

  expect(seen.registered).toEqual(['mclaude'])
  // The session is named by its ID and its folder, where a launcher's session names its launch.
  const first = seen.runs[0]?.argv ?? []
  expect(first.slice(0, 3)).toEqual(['/home/someone/.local/bin/mclaude', 'internal', 'mod-loaded'])
  expect(first).toContain('--session')
  expect(first.slice(-2)).toEqual(['--cwd', '/work'])
  expect(first).not.toContain('--launch')
  // The row is there, as in any session of Metaclaude's, once the program has answered.
  let row: unknown
  for (let turn = 0; turn < 30 && row === undefined; turn++) {
    await pause()
    const ui = await $.ui.mount({ ...LINE, surface: 'terminal' })
    row = await ui.find({ type: 'Text', text: /^bedrock$/ })
    await ui.unmount()
  }
  expect(row).toBeDefined()

  const answer = await $.command.run({ ...COMMAND, args: 'attach 3f2a the retry logic' })
  expect(answer.text).toBe('Attached 3f2a.')
  expect(seen.runs.at(-1)?.argv).toContain('--session')
})

test('without a launcher, nothing is asked in the name of a conversation that /clear has ended', async ($, on) => {
  const FIRST = '11111111-0000-4000-8000-000000000001'
  const SECOND = '22222222-0000-4000-8000-000000000002'
  let id = FIRST
  const seen = world(on, { env: { HOME: '/home/someone' }, sessionId: () => id })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  for (let turn = 0; turn < 20 && seen.runs.length === 0; turn++) await pause()
  expect(seen.runs.at(-1)?.argv).toContain(FIRST)
  const before = seen.runs.length

  // /clear: the conversation ends, and for a moment the session still has its old ID.
  await $.session.end({ reason: 'clear', sessionId: FIRST, resume: { id: FIRST } as never })
  const drawRow = async () => {
    const ui = await $.ui.mount({ ...LINE, surface: 'terminal' })
    const row = await ui.find({ type: 'Text', text: /^bedrock$/ })
    await ui.unmount()
    for (let turn = 0; turn < 5; turn++) await pause()
    return row
  }
  // The row is gone, and drawing it asks nothing for the old conversation: the
  // program would stage again what the end of that conversation has just removed.
  expect(await drawRow()).toBeUndefined()
  expect(seen.runs.length).toBe(before)

  // Under the new ID the session is read again, and the row is back.
  id = SECOND
  await drawRow()
  expect(seen.runs.at(-1)?.argv).toContain(SECOND)
  expect(await drawRow()).toBeDefined()
})

test('without a launcher and without the program, /mclaude says how to install it, and nothing else is drawn', async ($, on) => {
  const seen = world(on, { env: { HOME: '/home/someone' }, programs: [] })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return Text({ children: ['engine row'] })
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect(seen.registered).toEqual(['mclaude'])
  expect(seen.runs).toEqual([])
  const answer = await $.command.run({ ...COMMAND, args: '' })
  expect(answer.text).toContain('mclaude, is not on this machine yet')
  expect(answer.text).toContain(
    'curl -fsSL https://raw.githubusercontent.com/pykul/metaclaude/main/scripts/install.sh | sh',
  )
  expect(seen.opened).toEqual([])
  for (const place of [LINE, BAND]) {
    const ui = await $.ui.mount({ ...place, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /engine row/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Metaclaude/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('/mclaude opens the library over the whole window: a tree of what is attached and of the instances', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const { answer, ui } = await openBrowser($)

  expect(seen.opened).toEqual(['mclaude full'])
  expect(answer.text).toBe('The library is open.')
  expect(await ui.find({ type: 'Client', key: 'browser' })).toBeDefined()
  expect(await shows(ui, 'Attached to this session')).toBe(true)
  expect(await shows(ui, SKILL.label)).toBe(true)
  // The session's own instance is open, with its kinds. The other waits to be opened.
  expect(await shows(ui, "  this session's instance")).toBe(true)
  expect(await shows(ui, 'Memory files')).toBe(true)
  expect(await shows(ui, 'work')).toBe(true)
  expect(await shows(ui, /type to search/)).toBe(true)
  // Nothing under a kind is read until it is opened.
  expect(seen.runs.some((run) => run.argv[2] === 'children')).toBe(false)
  await ui.unmount()
})

test('the arrows walk the tree, and what is under a node is read when it is opened', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await onConversation($)

  expect(seen.runs.find((run) => run.argv[2] === 'children')?.argv).toEqual([
    '/opt/mclaude',
    'internal',
    'children',
    '--instance',
    'work',
    '--kind',
    'transcript',
    '--folder',
    '',
    '--from',
    '0',
    '--launch',
    '0123456789abcdef',
  ])
  // The row under the cursor says more about the file: here, that it is about to be deleted.
  expect(
    await shows(ui, / work\/conversation\/3f2a91c4 · Claude Code deletes it in about 3 days/),
  ).toBe(true)
  await ui.unmount()
})

test('Right opens a file to read, and typing finds in it', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await onConversation($)

  await keys(ui, 'right')
  expect(await shows(ui, 'The importer skips empty files now.')).toBe(true)
  expect(await shows(ui, 'Type to find in this file')).toBe(true)
  expect(seen.runs.find((run) => run.argv[2] === 'read')?.argv.slice(3, 8)).toEqual([
    TRANSCRIPT.id,
    '--from',
    '0',
    '--find',
    '',
  ])

  await keys(ui, 'i', 'm', 'p')
  expect(await shows(ui, /match 1 of 2/)).toBe(true)
  expect(seen.runs.filter((run) => run.argv[2] === 'read').at(-1)?.argv[7]).toBe('imp')
  // Left goes back to the tree.
  await keys(ui, 'backspace', 'backspace', 'backspace', 'left')
  expect(await shows(ui, 'Conversations')).toBe(true)
  await ui.unmount()
})

test('opening the library again shows the tree where it was, not the file, the actions or the search that Esc closed it on', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const first = await onConversation($)
  await keys(first, 'right')
  expect(await shows(first, 'Type to find in this file')).toBe(true)
  // Esc closes the whole library in a session: Claude Code keeps that key.
  await first.unmount()

  // In the file there is no pointer and the arrows only scroll, so the next opening
  // must not land there. It lands on the tree, with its folders open and the pointer in place.
  const { ui: second } = await openBrowser($)
  expect(await shows(second, 'Attached to this session')).toBe(true)
  expect(
    await second.find({ type: 'Text', text: 'Type to find in this file', in: 'browser' }),
  ).toBeUndefined()
  expect(await shows(second, TRANSCRIPT.label)).toBe(true)
  // The pointer moves at once.
  await keys(second, 'up')
  expect(await shows(second, /Enter close/)).toBe(true)

  // The same for a list of actions, and for a search.
  await keys(second, 'down', 'return')
  expect(await shows(second, 'Read it')).toBe(true)
  await second.unmount()
  const { ui: third } = await openBrowser($)
  expect(await shows(third, 'Attached to this session')).toBe(true)
  expect(await third.find({ type: 'Text', text: /Read it/, in: 'browser' })).toBeUndefined()
  await keys(third, 'i', 'm', 'p')
  expect(await shows(third, /imp/)).toBe(true)
  await third.unmount()
  const { ui: fourth } = await openBrowser($)
  expect(await shows(fourth, 'Type to search names and contents')).toBe(true)
  await fourth.unmount()
})

test('typing in the tree searches everything: the small files first, then the conversations', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const { ui } = await openBrowser($)
  await shows(ui, 'work')

  await keys(ui, 'i', 'm', 'p', 'o', 'r', 't')
  expect(await shows(ui, 'work › Conversations')).toBe(true)
  // The words around the match, on the same row. The pane in this test is 80 columns wide.
  expect(await shows(ui, /“…the importer skips/)).toBe(true)
  const searches = seen.runs
    .filter((run) => run.argv[2] === 'search')
    .map((run) => run.argv.slice(3, 7))
  // One search for the word as typed, not one for each letter.
  expect(searches).toEqual([
    ['--find', 'import', '--kind', 'quick'],
    ['--find', 'import', '--kind', 'transcript'],
  ])
  await ui.unmount()
})

test('Enter opens the actions of a file, reading first, and attaching asks what to use it for', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await onConversation($)

  await keys(ui, 'return')
  expect(await shows(ui, '❯ Read it')).toBe(true)
  expect(await shows(ui, 'Attach to this session')).toBe(true)
  expect(await shows(ui, 'Summarize: write a summary to attach in its place')).toBe(true)
  // The keys line is not dim: a key is drawn in the accent color.
  expect(await ui.find({ type: 'Text', text: 'Enter', in: 'browser' })).toBeDefined()
  await keys(ui, 'down', 'return')
  expect(await shows(ui, 'Use for: ')).toBe(true)
  await keys(ui, 't', 'h', 'e', 'space', 'f', 'i', 'x', 'return')

  expect(await shows(ui, / Attached work\/conversation\/3f2a91c4\./)).toBe(true)
  const attach = seen.runs.find((run) => run.argv[2] === 'attach')
  expect(attach?.argv).toEqual([
    '/opt/mclaude',
    'internal',
    'attach',
    TRANSCRIPT.id,
    '--use-for',
    'the fix',
    '--launch',
    '0123456789abcdef',
  ])
  // The model is given the new list, and the row under the prompt counts it.
  expect(seen.notes).toEqual(['[Metaclaude] current list with 2 attached'])
  await ui.unmount()
  const band = await $.ui.mount({ ...LINE, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: /^2 attached: / })).toBeDefined()
  await band.unmount()
})

test('with one instance the tree opens on it', async ($, on) => {
  world(on, { instances: [{ instance: 'bedrock', kinds: holds(1, 0, 3, 0) }] })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const { ui } = await openBrowser($)

  expect(await shows(ui, 'Conversations')).toBe(true)
  expect(await shows(ui, '  3')).toBe(true)
  await ui.unmount()
})

test('hundreds of files under a node do not stop the browser: it shows the first and offers the rest', async ($, on) => {
  // Claude Code draws nothing of a pane whose `Select` has more than 64 options. The browser
  // draws its own rows, so a long list must still show.
  const many = Array.from({ length: 40 }, (_, n) => ({
    ...SKILL,
    id: `work/skill/s${n}`,
    display: `work/skill/s${n}`,
    label: `s${n}: ${'a long description '.repeat(12)}`,
    pinned: false,
    attached: false,
  }))
  world(on, {
    instances: [{ instance: 'bedrock', kinds: holds(0, 400, 0, 0) }],
    children: { folders: [], items: many, total: 200 },
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const { ui } = await openBrowser($)
  await shows(ui, 'Skills')
  // Attached, its skill, bedrock, Memory files, Skills.
  await keys(ui, 'down', 'down', 'down', 'down', 'right')

  expect(await shows(ui, /^s0: a long description/)).toBe(true)
  await keys(ui, 'end')
  expect(await shows(ui, '… 160 more')).toBe(true)
  await ui.unmount()
})

test('a browser drawn before anything was read, as after the plugin was loaded again, reads it then', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // No /mclaude: the pane is already there, as it is when Claude Code reloads the mod under it.
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await shows(ui, 'work')).toBe(true)
  expect(seen.runs.filter((run) => run.argv[2] === 'view')).toHaveLength(1)
  await ui.unmount()
})

test('when mclaude cannot be asked, the library opens and says why', async ($, on) => {
  world(on, { viewError: 'Instance "bedrock" is no longer set up.' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const { answer, ui } = await openBrowser($)

  expect(answer.text).toBe('The library is open.')
  expect(await shows(ui, ' Instance "bedrock" is no longer set up.')).toBe(true)
  await ui.unmount()
})

test('when the message for the model is refused, it goes with the next /mclaude answer', async ($, on) => {
  world(on, { refuseNotes: true })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await onConversation($)
  // The actions, Attach under Read, and no words on what to use it for.
  await keys(ui, 'return', 'down', 'return', 'return')

  expect(await shows(ui, /Run \/mclaude once more/)).toBe(true)
  const answer = await $.command.run({ ...COMMAND, args: '' })
  expect(answer.context).toEqual(['[Metaclaude] current list with 2 attached'])
  await ui.unmount()
})

test('/mclaude attach works without the library open and answers with the new list for the model', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const answer = await $.command.run({ ...COMMAND, args: 'attach 3f2a the retry logic' })

  expect(answer.text).toBe('Attached 3f2a.')
  expect(answer.context).toEqual(['[Metaclaude] current list with 2 attached'])
  expect(seen.runs.find((run) => run.argv[2] === 'attach')?.argv.slice(3, 6)).toEqual([
    '3f2a',
    '--use-for',
    'the retry logic',
  ])
  expect((await $.command.run({ ...COMMAND, args: 'pin' })).text).toBe(
    'Usage: /mclaude pin <item> [what to use it for]',
  )
  expect((await $.command.run({ ...COMMAND, args: 'detach work/skill/missing' })).text).toBe(
    'No such item.',
  )
})

test('attaching a skill makes Claude Code load its skills again, after the command has answered', async ($, on) => {
  const order: string[] = []
  // The engine refuses the reload while /mclaude is still answering, so the mod asks again.
  world(on, { onTimer: () => order.push('timer') })
  on('command.run', { command: 'reload-skills' }, () => {
    order.push('reload-skills')

    return { text: 'Reloaded skills: 2 skills available (1 added).' }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const answer = await $.command.run({ ...COMMAND, args: 'attach work/skill/second' })
  expect(answer.text).toBe('Attached work/skill/second.')
  for (let turn = 0; turn < 100 && !order.includes('reload-skills'); turn++) await pause()
  expect(order.at(-1)).toBe('reload-skills')
  expect(order.filter((step) => step === 'reload-skills')).toHaveLength(1)

  // Attaching a conversation loads no skill, so nothing is asked.
  const before = order.length
  await $.command.run({ ...COMMAND, args: 'attach 3f2a' })
  for (let turn = 0; turn < 10; turn++) await pause()
  expect(order).toHaveLength(before)
})

test('Summarize, from the actions, asks a small model and saves the summary through mclaude', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await onConversation($)
  // Read, Attach, Pin, Summarize.
  await keys(ui, 'return', 'down', 'down', 'down', 'return')

  expect(await shows(ui, / Saved as work\/summary\/3f2a91c4\. It is under Summaries\./)).toBe(true)
  const saved = seen.runs.find((run) => run.argv[2] === 'save-summary')
  expect(saved?.stdin).toBe('The importer was fixed.')
  expect(saved?.argv[3]).toBe(TRANSCRIPT.id)
  await ui.unmount()
})

test('Archive, from the actions, keeps a copy and says so', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await onConversation($)
  await keys(ui, 'return', 'down', 'down', 'down', 'down', 'return')

  expect(
    await shows(
      ui,
      / Archived work\/conversation\/3f2a91c4\. The copy is in Metaclaude's own folder\./,
    ),
  ).toBe(true)
  expect(seen.runs.some((run) => run.argv[2] === 'archive')).toBe(true)
  await ui.unmount()
})

test('attaching a memory file hands its text to the model, since it only loads at the next start', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const answer = await $.command.run({ ...COMMAND, args: 'attach work/memory/CLAUDE.md' })

  expect(answer.context).toEqual([
    '[Metaclaude] current list with 2 attached',
    '[Metaclaude] Attached to this session: the notes',
  ])
  // An index of memory brings the files it links to, and the answer says so.
  expect(answer.text).toBe('Attached with the 2 memory files it links to: work/memory/CLAUDE.md.')
  expect(seen.notes).toEqual([])
})

test('a model call that is refused says so, and does not leave the browser stuck', async ($, on) => {
  world(on, { refuseModel: true })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await onConversation($)
  await keys(ui, 'return', 'down', 'down', 'down', 'return')

  expect(await shows(ui, / The summary could not be written: /)).toBe(true)
  // The tree still answers to keys.
  await keys(ui, 'left')
  expect(await shows(ui, 'Conversations')).toBe(true)
  await ui.unmount()
})
