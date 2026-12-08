// The in-session part of mclaude: the /mclaude browser and the row above the
// prompt. It reads no instance's files and parses no transcript. For
// everything it shows or changes it runs the mclaude binary that started the
// session, and hands the answer to what draws.
//
// It adds no context by itself through a hook: an organization can switch
// those hooks off for a person's mods. The list of attached conversations and
// the attached memory come from the plugin's SessionStart command hooks. After
// an attach here, what changed is handed over as a message for the model.
//
// The browser takes the whole window. It is drawn by `browser/view.ts`, a
// surface module that Claude Code runs where it draws, so that keys act at
// once. That module shows a tree, a reader and a search, all from the data
// this file gives it as props, and posts what it needs here. The launcher's
// screen runs the same `browser/core.ts`, so the two look and work the same.
import type { EngineInterface, Register } from 'claude-code'
import {
  EMPTY_MODEL,
  type Item,
  type Listing,
  type Model,
  type Reading,
  type Request,
  type SearchGroup,
  type Ui,
  withAttached,
  withoutNode,
} from './browser/core'
import type { BrowserPost, BrowserProps } from './browser/view'
import { rowWords } from './row'

const PANE = 'mclaude'

type Answer = {
  error?: string
  instance?: string
  incognito?: boolean
  attached?: Item[]
  index?: string
  notes?: string[]
  // The instances the session can attach from. In a full view only.
  instances?: Model['instances']
  // The text of a memory file or summary that was just attached, for the model.
  memo?: string
  // What came along with it, in words: "with the 6 memory files it links to".
  also?: string
  // True when the attached skills changed.
  reloadSkills?: boolean
  // For a compaction: what to send to the model, and what the summary was saved as.
  system?: string
  prompt?: string
  id?: string
  display?: string
}

// The launch this session belongs to and the binary that started it, both
// from the environment the launcher set. Empty when mclaude did not start it.
let launch = ''
let bin = ''
// True for a session that Metaclaude did not start: the user installed the
// plugin in this instance and ran plain `claude`. The program is then looked
// for on the machine, and is asked by the session's ID in place of a launch.
let standalone = false
// The session that has just ended, after /clear or when another took its
// place. Nothing is asked in its name any more: the program would stage for
// it again what its end has just removed.
let ended = ''
// True while the first request of a session is on its way.
let isStarting = false

/** What /mclaude says where the plugin is installed and the program is not. */
const INSTALL = [
  "Metaclaude's program, mclaude, is not on this machine yet. The plugin needs it to read and search what this instance holds. Install it with:",
  '  curl -fsSL https://raw.githubusercontent.com/pykul/metaclaude/main/scripts/install.sh | sh',
  'Then start a new session.',
].join('\n')

/**
 * True when the program can be asked about this session: the launcher started
 * it, or the plugin is installed here and the program was found.
 */
const isOurs = () => bin !== '' && (standalone || launch !== '')

/** Finds the program where the installer puts it. Empty when it is not there. */
async function findProgram($: EngineInterface): Promise<string> {
  const home = (await $.env.get('HOME')) ?? ''
  for (const candidate of ['mclaude', ...(home ? [`${home}/.local/bin/mclaude`] : [])]) {
    try {
      const ran = await $.process.run([candidate, '--version'], { timeoutMs: 10000 })
      if (ran.exitCode === 0) return candidate
    } catch {
      // Not there. The next place is tried.
    }
  }
  return ''
}
// What the browser and the row show. Null until the binary has answered once.
let model: Model | null = null
// Messages the model has not been given yet, kept for the next /mclaude answer.
let unsent: string[] = []
// Where the person was in the browser, so that opening it again returns there.
let savedUi: Ui | null = null
// The number of the last request taken from the browser.
let seen = 0
// How often /mclaude has opened the library. The pane starts each opening
// from the tree, wherever it was when Esc closed it.
let opening = 0
// True once the row has been drawn under the prompt. The row above the prompt
// is then left out: it is for a surface that has no place under it.
let isRowBelow = false
// The newest search and the newest read win. An answer to an older one is dropped.
let searchTurn = 0
let readTurn = 0
let isSearching = false
let wantedSearch: string | null = null
// True while the instances are being read.
let isReadingTree = false

const DONE: Record<string, string> = {
  attach: 'Attached',
  detach: 'Detached',
  pin: 'Pinned',
  unpin: 'Unpinned',
}

/** The most data the browser is handed. Claude Code takes 100,000 characters of props. */
const PROPS_CHARS = 80_000
const SEARCH_DELAY_MS = 250

/** Runs the mclaude binary and returns its JSON answer. */
async function ask<T = Answer>(
  $: EngineInterface,
  words: string[],
  stdin?: string,
): Promise<T & { error?: string }> {
  try {
    // A session without a launcher is known by its ID, which changes with /clear.
    const session = standalone ? await $.session.id() : ''
    if (standalone && session === ended) {
      return { error: 'This conversation has ended.' } as T & { error?: string }
    }
    const argv = standalone
      ? [bin, 'internal', ...words, '--session', session, '--cwd', await $.session.cwd()]
      : [bin, 'internal', ...words, '--launch', launch]
    const ran =
      stdin === undefined
        ? await $.process.run(argv, { timeoutMs: 120000 })
        : await $.process.run(argv, { stdin, timeoutMs: 120000 })
    return JSON.parse(ran.stdout) as T & { error?: string }
  } catch (error) {
    return { error: `Metaclaude could not be reached: ${String(error)}` } as T & { error?: string }
  }
}

function redraw($: EngineInterface): void {
  $.ui.invalidate('ui.render')
}

/** Takes the session's state from an answer of the binary. */
function take(answer: Answer): void {
  const base: Model = model ?? { ...EMPTY_MODEL, surface: 'pane' }
  model = withAttached(
    {
      ...base,
      instance: answer.instance ?? base.instance,
      incognito: answer.incognito ?? base.incognito,
      instances: answer.instances ?? base.instances,
      status: (answer.notes ?? []).join(' ') || base.status,
    },
    answer.attached ?? base.attached,
  )
}

/** Reads the session's state again and redraws. `full` also reads what the instances hold. */
async function refresh($: EngineInterface, full: boolean): Promise<void> {
  if (full) isReadingTree = true
  const answer = await ask($, [full ? 'view' : 'state'])
  if (full) isReadingTree = false
  if (answer.error) say(answer.error)
  else take(answer)
  redraw($)
}

function say(status: string): void {
  // Before anything was read there is no model yet, and what went wrong must
  // still be seen: a library that only says "Reading…" looks stuck for no reason.
  model = { ...(model ?? { ...EMPTY_MODEL, surface: 'pane' }), status }
}

/** Reports that the mod is running, and draws the row from the answer. */
async function started($: EngineInterface): Promise<void> {
  if (isStarting) return
  isStarting = true
  try {
    const answer = await ask($, ['mod-loaded'])
    if (!answer.error) {
      take(answer)
      redraw($)
    }
  } finally {
    isStarting = false
  }
}

const RELOAD_DELAY_MS = 300
const RELOAD_ATTEMPTS = 10

/**
 * Claude Code loads a plugin's skills when a session starts, and again when
 * asked. Attached skills travel in a plugin, so after one was attached or
 * taken out this asks, with the command a person would type. The engine
 * refuses a command from a mod that is still answering one, so the request
 * goes out a moment later, and again if `/mclaude` had not answered by then.
 */
function reloadSkills($: EngineInterface, attempt = 1): void {
  $.clock.after(RELOAD_DELAY_MS, () => {
    $.command.run({ command: 'reload-skills' }).catch(() => {
      if (attempt < RELOAD_ATTEMPTS) reloadSkills($, attempt + 1)
      else $.ui.toast('Metaclaude: run /reload-skills to use the skill in this session')
    })
  })
}

/**
 * Hands the model what changed, as messages: the new list of conversations,
 * and the text of a memory file or summary that was just attached. The
 * plugin's hooks hand both over only when a session starts, so during a session
 * the text travels this way. What is refused is kept for the next /mclaude answer.
 */
async function tell($: EngineInterface, texts: string[]): Promise<boolean> {
  let isTold = true
  for (const text of texts) {
    if (!text) continue
    try {
      const result = await $.session.append({
        message: { type: 'user', content: [{ type: 'text', text }] },
      })
      if (result && typeof result === 'object' && 'deny' in result) throw new Error('refused')
    } catch {
      unsent = [...unsent, text]
      isTold = false
    }
  }
  return isTold
}

/** The name of an asset for people, from what the browser has on screen. */
function nameOf(id: string): string {
  const all = [
    ...(model?.attached ?? []),
    ...Object.values(model?.listings ?? {}).flatMap((listing) => listing.items),
    ...(model?.results?.groups.flatMap((group) => group.items) ?? []),
  ]
  return all.find((item) => item.id === id)?.display ?? id
}

/**
 * The line that says an action was done. What came along with the item goes
 * before its name: the name of a project's memory file is long, and what
 * follows it is cut off in a narrow window.
 */
function done(action: string, name: string, also?: string): string {
  const did = DONE[action] ?? 'Done'
  return also ? `${did} ${also}: ${name}.` : `${did} ${name}.`
}

/** Attaches, detaches, pins, unpins or archives one asset. */
async function act($: EngineInterface, action: string, id: string, useFor: string): Promise<void> {
  say('Working…')
  redraw($)
  const words = useFor.trim() ? [action, id, '--use-for', useFor.trim()] : [action, id]
  const answer = await ask($, words)
  if (answer.error) {
    say(answer.error)
  } else if (action === 'archive') {
    say(`Archived ${nameOf(id)}. The copy is in Metaclaude's own folder.`)
  } else {
    take(answer)
    if (answer.reloadSkills) reloadSkills($)
    const isTold = await tell($, [answer.index ?? '', answer.memo ?? ''])
    say(
      `${done(action, nameOf(id), answer.also)}${isTold ? '' : ' Run /mclaude once more so Claude learns of it.'}`,
    )
  }
  redraw($)
}

/** Writes a summary of a conversation with a small model, and saves it as an asset. */
async function compact($: EngineInterface, id: string): Promise<void> {
  try {
    say('Reading the conversation…')
    redraw($)
    const request = await ask($, ['compact-request', id])
    if (request.error || !request.prompt) {
      say(request.error ?? 'The conversation could not be read.')
      return redraw($)
    }
    say('Writing the summary with a small model. This is billed to this session.')
    redraw($)
    const reply = await $.model.complete({
      model: 'haiku',
      system: request.system ?? '',
      prompt: request.prompt,
      maxTokens: 1500,
      timeoutMs: 180000,
    })
    if (!reply.isAnswered) {
      say(`The summary could not be written: ${reply.reason}.`)
      return redraw($)
    }
    const saved = await ask($, ['save-summary', id], reply.text)
    // The new summary shows under Summaries once the tree is read again.
    if (model) model = withoutNode(model, `i:${id.split('/')[0] ?? ''}`)
    await refresh($, true)
    say(saved.error ?? `Saved as ${saved.display ?? saved.id}. It is under Summaries.`)
  } catch (error) {
    // A refused request rejects, for example a model the organization blocks.
    say(`The summary could not be written: ${String(error)}`)
  }
  redraw($)
}

/** Runs one search: the small files first, then the conversations. A newer search waits its turn. */
async function search($: EngineInterface, query: string): Promise<void> {
  if (isSearching) {
    wantedSearch = query
    return
  }
  isSearching = true
  const turn = searchTurn
  const isCurrent = () => turn === searchTurn && model !== null
  const quick = await ask<{ groups: SearchGroup[]; note: string }>($, [
    'search',
    '--find',
    query,
    '--kind',
    'quick',
  ])
  if (isCurrent() && model) {
    model = quick.error
      ? { ...model, status: quick.error }
      : { ...model, results: { query, groups: quick.groups, busy: true, note: '' } }
    redraw($)
    const slow = await ask<{ groups: SearchGroup[]; note: string }>($, [
      'search',
      '--find',
      query,
      '--kind',
      'transcript',
    ])
    if (isCurrent() && model) {
      model = {
        ...model,
        results: {
          query,
          groups: [...(quick.groups ?? []), ...(slow.groups ?? [])],
          busy: false,
          note: [quick.note, slow.note, slow.error].filter(Boolean).join(' '),
        },
      }
      redraw($)
    }
  }
  isSearching = false
  if (wantedSearch !== null) {
    const next = wantedSearch
    wantedSearch = null
    void search($, next)
  }
}

/** Does what the browser asked for. Nothing here waits on the person. */
function fulfil($: EngineInterface, request: Request): void {
  if (!model) return
  switch (request.type) {
    case 'children':
      void ask<Listing>($, [
        'children',
        '--instance',
        request.instance,
        '--kind',
        request.kind,
        '--folder',
        request.folder,
        '--from',
        String(request.from),
      ]).then((answer) => {
        if (!model) return
        model = answer.error
          ? { ...model, status: answer.error }
          : { ...model, listings: { ...model.listings, [request.node]: answer } }
        redraw($)
      })
      break
    case 'forget':
      model = withoutNode(model, request.node)
      break
    case 'unread':
      readTurn++
      model = { ...model, reading: null }
      break
    case 'read': {
      const turn = ++readTurn
      void ask<Reading>($, [
        'read',
        request.id,
        '--from',
        String(request.from),
        '--find',
        request.find,
      ]).then((answer) => {
        if (!model || turn !== readTurn) return
        model = answer.error ? { ...model, status: answer.error } : { ...model, reading: answer }
        redraw($)
      })
      break
    }
    case 'search': {
      const turn = ++searchTurn
      model = { ...model, results: { query: request.query, groups: [], busy: true, note: '' } }
      // A moment, so that a word typed quickly is searched once.
      $.clock.after(SEARCH_DELAY_MS, () => {
        if (turn === searchTurn) void search($, request.query)
      })
      break
    }
    case 'act':
      if (request.action === 'compact') void compact($, request.id)
      else void act($, request.action, request.id, request.useFor)
      break
  }
}

/**
 * What the browser is handed. Claude Code bounds a surface module's props, so
 * when there is too much, what is not on screen goes first: the lists under
 * nodes that are closed, then lines of the open file.
 */
function propsFor(columns: number, rows: number): BrowserProps {
  let data: Model = model ?? { ...EMPTY_MODEL, surface: 'pane' }
  const size = () => JSON.stringify(data).length
  if (size() > PROPS_CHARS) {
    const open = new Set(savedUi?.open ?? [])
    data = {
      ...data,
      listings: Object.fromEntries(Object.entries(data.listings).filter(([key]) => open.has(key))),
    }
  }
  while (size() > PROPS_CHARS && data.reading && data.reading.lines.length > 20) {
    const lines = data.reading.lines.slice(0, Math.floor(data.reading.lines.length / 2))
    data = { ...data, reading: { ...data.reading, lines } }
  }
  while (size() > PROPS_CHARS && Object.keys(data.listings).length > 0) {
    const [largest] = Object.entries(data.listings).sort(
      (one, other) => JSON.stringify(other[1]).length - JSON.stringify(one[1]).length,
    )
    data = {
      ...data,
      listings: Object.fromEntries(
        Object.entries(data.listings).filter(([key]) => key !== largest?.[0]),
      ),
    }
  }
  return { model: data, ui: savedUi, seen, opening, columns, rows }
}

// The three colors of Metaclaude's mark, in the mark's order from its top
// band to its foot, on the three short words that say what the row is: the
// name, the instance, the command. So the row reads as Metaclaude's own and
// not as one of Claude Code's lines. What is attached stays in the terminal's
// own color: it is what a person reads, and a whole line in color is hard to
// read. The orange and the violet are the mark's own, as in `src/ui/logo.ts`,
// and a test holds them to it. The pink is a pinker one than the mark's: as
// text, the mark's rose reads as the red of an alert.
const ROW_NAME_COLOR = '#ff9a4d'
const ROW_INSTANCE_COLOR = '#ff79c6'
const ROW_COMMAND_COLOR = '#a06bff'

// The room the pane last gave, for a message that arrives between two drawings.
let room = { columns: 100, rows: 30 }

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    launch = (await $.env.get('MCLAUDE_LAUNCH')) ?? ''
    bin = (await $.env.get('MCLAUDE_BIN')) ?? ''
    standalone = !launch
    if (standalone) bin = await findProgram($)
    // Without a launcher the command is there even when the program is not: it says how to get it.
    if (standalone || bin) {
      // A refused name throws, and a hook that throws is skipped: catch it.
      try {
        await $.command.register({
          name: 'mclaude',
          description: 'Browse, read, search and attach memory, skills and conversations',
          argumentHint: '[attach|detach|pin|unpin <item> [what to use it for]]',
          immediate: true,
        })
      } catch {
        $.ui.toast('Metaclaude: the /mclaude command could not be added')
      }
      // The first request also tells mclaude that the mod loads in this instance.
      if (bin) void started($)
    }

    return next(e)
  })

  // After /clear, and when another conversation takes this one's place, the
  // process goes on under a new session. A session without a launcher is known
  // by its ID, so what the row shows is read again for the new one.
  on('session.end', async ($, e, next) => {
    const result = await next(e)
    if (standalone && bin && (e.reason === 'clear' || e.reason === 'resume')) {
      // The row goes until the new session has been read. It is read when the
      // row is next drawn, by which time the session has its new ID.
      ended = e.sessionId
      model = null
      redraw($)
    }
    return result
  })

  on('command.run', { command: 'mclaude' }, async ($, e) => {
    if (standalone && !bin) return { text: INSTALL }
    if (!isOurs())
      return { text: 'This session was not started by Metaclaude. Start one with: mclaude' }
    const words = e.args.trim().split(/\s+/).filter(Boolean)
    const action = words[0] ?? ''

    if (action in DONE) {
      const asset = words[1]
      if (!asset) return { text: `Usage: /mclaude ${action} <item> [what to use it for]` }
      const useFor = words.slice(2).join(' ')
      const answer = await ask($, useFor ? [action, asset, '--use-for', useFor] : [action, asset])
      if (answer.error) return { text: answer.error }
      take(answer)
      if (answer.reloadSkills) reloadSkills($)
      redraw($)
      return {
        text: done(action, asset, answer.also),
        context: [answer.index ?? '', answer.memo ?? ''].filter((text) => text.length > 0),
      }
    }

    // The browser opens at once, over the whole window, and fills in as the binary answers.
    seen = 0
    opening++
    // Esc closes the library whatever is open in it. A file that was being
    // read, a list of actions or a search does not come back with the next
    // opening: it opens on the tree, with its folders and its pointer as they were.
    if (savedUi) savedUi = { ...savedUi, reader: null, menu: null, query: '', typing: false }
    if (model) model = { ...model, status: '', reading: null, results: null }
    let text: string
    try {
      const placed = await $.ui.open({
        id: PANE,
        title: 'library',
        focus: true,
        closeOnEscape: true,
        placement: 'full',
      })
      text = placed.isPlaced
        ? 'The library is open.'
        : `The library is open but not drawn yet: ${placed.reason}`
    } catch (error) {
      return { text: `The library could not be opened: ${String(error)}` }
    }
    void refresh($, true)
    // Anything the model was not told yet goes with this answer.
    const context = unsent
    unsent = []
    return context.length > 0 ? { text, context } : { text }
  })

  on('ui.message', async ($, e) => {
    const post = e.data as unknown as BrowserPost | null
    if (!post || typeof post !== 'object' || !Array.isArray(post.requests)) return {}
    savedUi = post.ui ?? savedUi
    for (const entry of post.requests) {
      if (entry.n <= seen) continue
      seen = entry.n
      fulfil($, entry.request)
    }
    return { props: propsFor(room.columns, room.rows) }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text } = elements
    room = { columns: e.props.bodyColumns, rows: e.props.scroll.bodyRows }
    // Claude Code loads this file again when the plugin on disk changes, as
    // after an upgrade of mclaude, and what was read is gone then. A browser
    // that is drawn without it reads it again.
    if (isOurs() && !model?.instances && !isReadingTree) void refresh($, true)
    if (!isOurs()) {
      return Box({
        children: [
          Text({
            dimColor: true,
            children: ['This session was not started by Metaclaude. Start one with: mclaude'],
          }),
        ],
      })
    }
    // A surface module runs only where Claude Code offers `Client`, which is in a terminal.
    if (!('Client' in elements)) {
      return Box({
        children: [
          Text({ dimColor: true, children: ['The Metaclaude library is drawn in a terminal.'] }),
        ],
      })
    }
    return elements.Client({
      key: 'browser',
      module: './browser/view.ts',
      props: propsFor(room.columns, room.rows),
      width: room.columns,
      height: room.rows,
      autoFocus: true,
    })
  })

  // The row: which instance this session runs in, what it has attached, and
  // how to open the library. It stands under the prompt, in the place of the
  // status line, where it is out of the way of what Claude says. The person's
  // own status line, if they have one, keeps its place under it.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    if (isOurs() && !model) void started($)
    const theirs = await next(e)
    // With one row to spare, the person's own status line has it.
    const rows = e.props.maxRows - (e.props.text ? 1 : 0)
    if (!isOurs() || !model || rows < 1) {
      isRowBelow = false
      return theirs
    }
    if (!isRowBelow) {
      isRowBelow = true
      redraw($)
    }
    const { Box } = $.ui.resolve(e)
    return Box({
      flexDirection: 'column',
      children: [rowOf($.ui.resolve(e), model, e.props.columns), theirs],
    })
  })

  // Where there is no place under the prompt, the row stands above it.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (isOurs() && !model) void started($)
    if (!isOurs() || !model || isRowBelow) return next(e)
    return rowOf($.ui.resolve(e), model, e.props.bodyColumns)
  })
}

/**
 * The row, as one line: "Metaclaude · instance work · 2 attached: … · /mclaude
 * opens the library". The word "instance" stands before the name: a name alone
 * says too little, and an instance called "claude" next to "Metaclaude" reads
 * as a stutter. `row.ts` chooses its words for the width it has, so that it
 * stays one line.
 */
function rowOf(
  elements: { Box: (props: never) => unknown; Text: (props: never) => unknown },
  shown: Model,
  columns: number,
) {
  const Box = elements.Box as (props: Record<string, unknown>) => never
  const Text = elements.Text as (props: Record<string, unknown>) => never
  const { attached, hint } = rowWords(shown, columns)
  const dot = () => Text({ dimColor: true, children: ['·'] })
  return Box({
    flexDirection: 'row',
    columnGap: 1,
    children: [
      ...(shown.incognito
        ? [Text({ color: 'magenta', bold: true, children: ['incognito'] }), dot()]
        : []),
      Text({ color: ROW_NAME_COLOR, bold: true, children: ['Metaclaude'] }),
      dot(),
      Text({ dimColor: true, children: ['instance'] }),
      Text({ color: ROW_INSTANCE_COLOR, bold: true, children: [shown.instance] }),
      ...(attached
        ? [
            dot(),
            Text({
              ...(shown.attached.length ? {} : { dimColor: true }),
              children: [attached],
            }),
          ]
        : []),
      ...(hint
        ? [
            dot(),
            Text({ color: ROW_COMMAND_COLOR, bold: true, children: ['/mclaude'] }),
            ...(hint.includes('opens')
              ? [Text({ dimColor: true, children: ['opens the library'] })]
              : []),
          ]
        : []),
    ],
  })
}
