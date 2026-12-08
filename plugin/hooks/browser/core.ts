// The browser: one tree of what the instances hold, a reader for one file,
// and a search over all of it. This file is its whole behavior, with no
// drawing library and no access to anything: keys go in, and out come the next
// state, what to ask the binary for, and rows of colored text.
//
// Two hosts run it, so that they look and work the same. The pane is a
// surface module of the plugin, which Claude Code runs where it draws. The
// launcher's screen is an Ink component. Each host hands over keys, fulfils
// the requests and paints the rows.

export type Kind = 'memory' | 'skill' | 'transcript' | 'summary'

/** The kinds in the order the tree shows them. */
export const KINDS: readonly Kind[] = ['memory', 'skill', 'transcript', 'summary']

export const KIND_NAMES: Record<string, string> = {
  memory: 'Memory files',
  skill: 'Skills',
  transcript: 'Conversations',
  summary: 'Summaries',
}

const KIND_COLORS: Record<string, string> = {
  memory: 'yellow',
  skill: 'green',
  transcript: 'blue',
  summary: 'magenta',
}

/** One asset, as a row shows it. */
export interface Item {
  /** The asset exactly, with a session ID in full. `display` is the same for people. */
  id: string
  display: string
  kind: string
  instance: string
  label: string
  size: string
  date: string
  attached: boolean
  pinned: boolean
  useFor: string
  warning?: string
  /** A few words around what a search found in its content. */
  match?: string
}

/** A folder inside a kind: the memory or the conversations of one project. */
export interface Folder {
  path: string
  label: string
  count: number
}

/** What sits under one node of the tree. */
export interface Listing {
  folders: Folder[]
  items: Item[]
  /** How many items the node has in all. `items` holds the first of them. */
  total: number
}

export interface InstanceInfo {
  instance: string
  kinds: { kind: string; count: number }[]
}

/** A window of one file's lines, for the reader. */
export interface Reading {
  id: string
  title: string
  meta: string
  /** The index of the first line in `lines`, and how many lines the file has. */
  from: number
  lines: string[]
  total: number
  /** The text that was looked for, and the lines that hold it. */
  find: string
  matches: number[]
}

export interface SearchGroup {
  instance: string
  kind: string
  items: Item[]
  more: boolean
}

export interface Results {
  query: string
  groups: SearchGroup[]
  /** True while a part of the search is still running. */
  busy: boolean
  /** What to say under the results, such as how far a search got. */
  note: string
}

/** Everything the browser shows that comes from outside it. */
export interface Model {
  /** `pane` inside a session, where an asset can be attached. `screen` in the launcher. */
  surface: 'pane' | 'screen'
  /** True where a conversation can be resumed from here: the launcher's screen, when it is home. */
  resume?: boolean
  /** True where a new session can be started with a conversation attached: the same screen. */
  start?: boolean
  /** True when it was opened to pin: Enter on an item pins it, or unpins it, with no list of actions. */
  pinning?: boolean
  /** The session's own instance. Empty in the launcher. */
  instance: string
  incognito: boolean
  /** What this session has attached, or in the launcher what is pinned. */
  attached: Item[]
  /** Null until the instances have been read. */
  instances: InstanceInfo[] | null
  /** What sits under each open node, by the node's key. */
  listings: Record<string, Listing>
  reading: Reading | null
  results: Results | null
  /** One line about what just happened. */
  status: string
}

export const EMPTY_MODEL: Model = {
  surface: 'pane',
  instance: '',
  incognito: false,
  attached: [],
  instances: null,
  listings: {},
  reading: null,
  results: null,
  status: '',
}

/** Where the person is. Small and plain, so a host can keep it between two openings. */
export interface Ui {
  /** The keys of the open nodes. */
  open: string[]
  /** The key of the row the cursor is on. */
  cursor: string
  /** The first row drawn, when there are more than fit. */
  top: number
  /** The search text. Empty shows the tree. */
  query: string
  /** True while the last key typed text, so a space is text too. */
  typing: boolean
  reader: { id: string; top: number; find: string; hit: number } | null
  menu: { id: string; at: number; ask: string | null; text: string } | null
  /** True once the session's own instance was opened for the first time. */
  started: boolean
}

export const START: Ui = {
  open: ['g:attached'],
  cursor: '',
  top: 0,
  query: '',
  typing: false,
  reader: null,
  menu: null,
  started: false,
}

/** What the browser needs from its host. */
export type Request =
  | { type: 'children'; node: string; instance: string; kind: string; folder: string; from: number }
  | { type: 'forget'; node: string }
  | { type: 'read'; id: string; from: number; find: string }
  | { type: 'unread' }
  | { type: 'search'; query: string }
  | { type: 'act'; action: string; id: string; useFor: string }

export interface Key {
  /** `up`, `down`, `left`, `right`, `return`, `escape`, `backspace`, `space`, `pageup`, ... or the character typed. */
  key: string
  ctrl?: boolean
  meta?: boolean
}

export interface Size {
  columns: number
  rows: number
}

export interface Span {
  text: string
  color?: string
  bold?: boolean
  dim?: boolean
  inverse?: boolean
}

export type Line = Span[]

/** How many lines of a file the reader asks for at a time. */
export const READ_LINES = 400
const CHROME_ROWS = 5
const ACCENT = '#d77757'

// ---------------------------------------------------------------- the tree

interface Row {
  key: string
  parent: string
  depth: number
  type: 'group' | 'instance' | 'kind' | 'folder' | 'item' | 'more' | 'note' | 'head'
  label: string
  detail: string
  color?: string
  count?: number
  item?: Item
  /** For a kind or a folder: what to ask for its children with. */
  node?: { instance: string; kind: string; folder: string }
}

const isNode = (row: Row) =>
  row.type === 'group' || row.type === 'instance' || row.type === 'kind' || row.type === 'folder'
const canFocus = (row: Row) => row.type !== 'note' && row.type !== 'head'

/** How much of a name a search result shows, so that the words around the match fit beside it. */
const MATCH_LABEL = 46

function itemRow(item: Item, parent: string, depth: number): Row {
  const detail = [item.match ? `“${item.match}”` : '', item.size, item.date]
    .filter(Boolean)
    .join(' · ')
  const label =
    item.match && item.label.length > MATCH_LABEL
      ? `${item.label.slice(0, MATCH_LABEL - 1)}…`
      : item.label
  return { key: `a:${item.id}@${parent}`, parent, depth, type: 'item', label, detail, item }
}

function listingRows(
  ui: Ui,
  model: Model,
  key: string,
  node: { instance: string; kind: string },
  depth: number,
  count: number,
): Row[] {
  const listing = model.listings[key]
  if (!listing) {
    if (count === 0) {
      const label =
        node.kind === 'skill'
          ? 'None of its own. Skills that come from plugins are not listed.'
          : 'Nothing here.'
      return [{ key: `n:${key}`, parent: key, depth, type: 'note', label, detail: '' }]
    }
    return [{ key: `n:${key}`, parent: key, depth, type: 'note', label: 'Reading…', detail: '' }]
  }
  const rows: Row[] = []
  // An instance's own memory files come before the folders of its projects.
  const itemsFirst = node.kind === 'memory'
  if (itemsFirst) for (const item of listing.items) rows.push(itemRow(item, key, depth))
  for (const folder of listing.folders) {
    const folderKey = `f:${node.instance}/${node.kind}/${folder.path}`
    rows.push({
      key: folderKey,
      parent: key,
      depth,
      type: 'folder',
      label: folder.label,
      detail: '',
      count: folder.count,
      node: { ...node, folder: folder.path },
    })
    if (ui.open.includes(folderKey)) {
      rows.push(...listingRows(ui, model, folderKey, node, depth + 1, folder.count))
    }
  }
  if (!itemsFirst) for (const item of listing.items) rows.push(itemRow(item, key, depth))
  if (listing.total > listing.items.length) {
    rows.push({
      key: `m:${key}`,
      parent: key,
      depth,
      type: 'more',
      label: `… ${listing.total - listing.items.length} more`,
      detail: 'Enter shows the next ones. Typing searches all of them.',
    })
  }
  if (listing.folders.length === 0 && listing.items.length === 0) {
    rows.push({
      key: `n:${key}`,
      parent: key,
      depth,
      type: 'note',
      label: 'Nothing here.',
      detail: '',
    })
  }
  return rows
}

function treeRows(ui: Ui, model: Model): Row[] {
  const rows: Row[] = []
  const group = 'g:attached'
  rows.push({
    key: group,
    parent: '',
    depth: 0,
    type: 'group',
    label: model.surface === 'pane' ? 'Attached to this session' : 'Pinned for every session',
    detail: '',
    count: model.attached.length,
  })
  if (ui.open.includes(group)) {
    if (model.attached.length === 0) {
      rows.push({
        key: 'n:attached',
        parent: group,
        depth: 1,
        type: 'note',
        label:
          model.surface === 'pane'
            ? 'Nothing yet. Enter on a file offers to attach it.'
            : 'Nothing yet. Enter on a file offers to pin it.',
        detail: '',
      })
    }
    for (const item of model.attached) {
      rows.push({ ...itemRow(item, group, 1), detail: [item.instance, item.size].join(' · ') })
    }
  }
  if (model.instances === null) {
    rows.push({
      key: 'n:instances',
      parent: '',
      depth: 0,
      type: 'note',
      label: 'Reading what your instances hold…',
      detail: '',
    })
    return rows
  }
  for (const info of model.instances) {
    const instanceKey = `i:${info.instance}`
    rows.push({
      key: instanceKey,
      parent: '',
      depth: 0,
      type: 'instance',
      label: info.instance,
      detail: info.instance === model.instance ? "this session's instance" : '',
    })
    if (!ui.open.includes(instanceKey)) continue
    for (const kind of KINDS) {
      const count = info.kinds.find((entry) => entry.kind === kind)?.count ?? 0
      const kindKey = `k:${info.instance}/${kind}`
      const node = { instance: info.instance, kind }
      const color = KIND_COLORS[kind]
      rows.push({
        key: kindKey,
        parent: instanceKey,
        depth: 1,
        type: 'kind',
        label: KIND_NAMES[kind] ?? kind,
        detail: '',
        ...(color ? { color } : {}),
        count,
        node: { ...node, folder: '' },
      })
      if (ui.open.includes(kindKey)) rows.push(...listingRows(ui, model, kindKey, node, 2, count))
    }
  }
  return rows
}

function resultRows(ui: Ui, model: Model): Row[] {
  const results = model.results?.query === ui.query ? model.results : null
  const rows: Row[] = []
  for (const group of results?.groups ?? []) {
    const head = `h:${group.instance}/${group.kind}`
    const color = KIND_COLORS[group.kind]
    rows.push({
      key: head,
      parent: '',
      depth: 0,
      type: 'head',
      label: `${group.instance} › ${KIND_NAMES[group.kind] ?? group.kind}`,
      detail: group.more ? 'the first matches' : '',
      ...(color ? { color } : {}),
    })
    for (const item of group.items) rows.push(itemRow(item, head, 1))
  }
  const busy = !results || results.busy
  if (busy) {
    rows.push({
      key: 'n:busy',
      parent: '',
      depth: 0,
      type: 'note',
      label: 'Searching…',
      detail: '',
    })
  } else if (rows.length === 0) {
    rows.push({
      key: 'n:none',
      parent: '',
      depth: 0,
      type: 'note',
      label: `Nothing matches “${ui.query}”.`,
      detail: '',
    })
  }
  if (results?.note) {
    rows.push({
      key: 'n:note',
      parent: '',
      depth: 0,
      type: 'note',
      label: results.note,
      detail: '',
    })
  }
  return rows
}

const visibleRows = (ui: Ui, model: Model): Row[] =>
  ui.query ? resultRows(ui, model) : treeRows(ui, model)

const bodyRows = (size: Size) => Math.max(3, size.rows - CHROME_ROWS)

/** Every asset the model knows, to find one by its ID. */
function findItem(model: Model, id: string): Item | undefined {
  const all = [
    ...model.attached,
    ...Object.values(model.listings).flatMap((listing) => listing.items),
    ...(model.results?.groups.flatMap((group) => group.items) ?? []),
  ]
  return all.find((item) => item.id === id)
}

// ---------------------------------------------------------------- the menu

/** A conversation or a summary is attached with a few words on what to use it for. */
const takesWords = (item: Item) => item.kind === 'transcript' || item.kind === 'summary'

interface Choice {
  action: string
  label: string
  /** True when the action takes a few words on what to use the asset for. */
  asks: boolean
}

/** What can be done with an item, the mildest first. `reading` leaves out Read: the file is open. */
function choices(model: Model, item: Item, reading: boolean): Choice[] {
  const list: Choice[] = reading ? [] : [{ action: 'read', label: 'Read it', asks: false }]
  const worded = takesWords(item)
  if (model.surface === 'pane') {
    if (item.attached && !item.pinned) {
      list.push({ action: 'detach', label: 'Detach from this session', asks: false })
    } else if (!item.attached) {
      list.push({ action: 'attach', label: 'Attach to this session', asks: worded })
    }
  }
  // The launcher has no session to attach to, so it offers to start one: the
  // same move as `mclaude <instance> --attach <conversation>`. Which instance
  // is asked next, by the screen that opened the library.
  if (model.start && item.kind === 'transcript') {
    list.push({ action: 'start', label: 'New session with this attached', asks: false })
  }
  list.push(
    item.pinned
      ? { action: 'unpin', label: 'Unpin: stop attaching it in every session', asks: false }
      : { action: 'pin', label: 'Pin: attach it in every session', asks: worded },
  )
  if (item.kind === 'transcript') {
    if (model.resume) {
      list.push({ action: 'resume', label: 'Resume: go back into this conversation', asks: false })
    }
    list.push({
      action: 'compact',
      label: 'Summarize: write a summary to attach in its place',
      asks: false,
    })
    list.push({ action: 'archive', label: 'Archive a copy that outlives the cleanup', asks: false })
  }
  list.push({ action: 'cancel', label: 'Cancel', asks: false })
  return list
}

// ---------------------------------------------------------------- keys

interface Step {
  ui: Ui
  requests: Request[]
}

const isText = (key: Key) => key.key.length === 1 && !key.ctrl && !key.meta && key.key >= ' '

function moveCursor(ui: Ui, rows: Row[], size: Size, by: number | 'first' | 'last'): Ui {
  const stops = rows.filter(canFocus)
  if (stops.length === 0) return ui
  const at = Math.max(
    0,
    stops.findIndex((row) => row.key === ui.cursor),
  )
  const next =
    by === 'first'
      ? 0
      : by === 'last'
        ? stops.length - 1
        : Math.max(0, Math.min(stops.length - 1, at + by))
  return scrollTo({ ...ui, cursor: (stops[next] as Row).key }, rows, size)
}

/** Moves the window so the cursor is in it. */
function scrollTo(ui: Ui, rows: Row[], size: Size): Ui {
  const index = rows.findIndex((row) => row.key === ui.cursor)
  if (index === -1) return ui
  const height = bodyRows(size)
  let top = ui.top
  if (index < top) top = index
  if (index >= top + height) top = index - height + 1
  // A heading or a note just above the cursor is worth showing.
  if (index === top && index > 0 && !canFocus(rows[index - 1] as Row)) top = index - 1
  return top === ui.top ? ui : { ...ui, top }
}

function openReader(ui: Ui, id: string): Step {
  const find = ui.query
  return {
    ui: { ...ui, reader: { id, top: 0, find, hit: -1 }, typing: false, menu: null },
    requests: [{ type: 'read', id, from: 0, find }],
  }
}

function openNode(ui: Ui, model: Model, row: Row): Step {
  const ui2 = ui.open.includes(row.key) ? ui : { ...ui, open: [...ui.open, row.key] }
  const requests: Request[] =
    row.node && !model.listings[row.key] && (row.count ?? 0) > 0
      ? [{ type: 'children', node: row.key, ...row.node, from: 0 }]
      : []
  return { ui: ui2, requests }
}

/** True when a node's key is `node` or lies under it in the tree. */
export function isUnder(key: string, node: string): boolean {
  if (key === node) return true
  const name = node.slice(2)
  if (node.startsWith('i:')) return key.startsWith(`k:${name}/`) || key.startsWith(`f:${name}/`)
  if (node.startsWith('k:')) return key.startsWith(`f:${name}/`)
  return false
}

function closeNode(ui: Ui, row: Row): Step {
  return {
    ui: { ...ui, open: ui.open.filter((key) => !isUnder(key, row.key)) },
    requests: row.type === 'group' ? [] : [{ type: 'forget', node: row.key }],
  }
}

function search(ui: Ui, query: string): Step {
  const next = { ...ui, query, typing: true, cursor: '', top: 0 }
  return { ui: next, requests: query.trim() ? [{ type: 'search', query }] : [] }
}

function pressMenu(ui: Ui, model: Model, key: Key): Step {
  const menu = ui.menu
  const item = menu ? findItem(model, menu.id) : undefined
  if (!menu || !item) return { ui: { ...ui, menu: null }, requests: [] }
  const close = { ui: { ...ui, menu: null }, requests: [] }
  // Esc leaves the list, and the words too, typed or not.
  if (key.key === 'escape') return close
  if (menu.ask !== null) {
    // The few words on what to use it for.
    if (key.key === 'return') {
      return {
        ui: { ...ui, menu: null },
        requests: [{ type: 'act', action: menu.ask, id: item.id, useFor: menu.text.trim() }],
      }
    }
    if (key.key === 'left' && menu.text === '') return close
    if (key.key === 'backspace') {
      return { ui: { ...ui, menu: { ...menu, text: menu.text.slice(0, -1) } }, requests: [] }
    }
    const typed = key.key === 'space' ? ' ' : isText(key) ? key.key : ''
    return typed
      ? { ui: { ...ui, menu: { ...menu, text: menu.text + typed } }, requests: [] }
      : { ui, requests: [] }
  }
  const list = choices(model, item, ui.reader !== null)
  if (key.key === 'up' || key.key === 'down') {
    const at = (menu.at + (key.key === 'up' ? list.length - 1 : 1)) % list.length
    return { ui: { ...ui, menu: { ...menu, at } }, requests: [] }
  }
  if (key.key === 'left' || key.key === 'backspace') return close
  if (key.key === 'return') {
    const choice = list[menu.at]
    if (!choice || choice.action === 'cancel') return close
    if (choice.action === 'read') return openReader(ui, item.id)
    if (choice.asks)
      return { ui: { ...ui, menu: { ...menu, ask: choice.action, text: '' } }, requests: [] }
    return {
      ui: { ...ui, menu: null },
      requests: [{ type: 'act', action: choice.action, id: item.id, useFor: '' }],
    }
  }
  return { ui, requests: [] }
}

function pressReader(ui: Ui, model: Model, key: Key, size: Size): Step {
  const reader = ui.reader
  if (!reader) return { ui, requests: [] }
  const reading = model.reading?.id === reader.id ? model.reading : null
  const total = reading?.total ?? 0
  const page = Math.max(1, bodyRows(size) - 3)
  const requests: Request[] = []
  const at = (top: number, more: Partial<NonNullable<Ui['reader']>> = {}): Step => {
    const clamped = Math.max(0, Math.min(Math.max(0, total - 1), top))
    // A place outside the lines at hand needs the lines around it.
    if (
      reading &&
      (clamped < reading.from || clamped + page >= reading.from + reading.lines.length)
    ) {
      const loaded = reading.from + reading.lines.length
      if (clamped < reading.from || loaded < total) {
        requests.push({
          type: 'read',
          id: reader.id,
          from: Math.max(0, clamped - Math.floor(READ_LINES / 4)),
          find: more.find ?? reader.find,
        })
      }
    }
    return { ui: { ...ui, reader: { ...reader, ...more, top: clamped } }, requests }
  }
  const find = (text: string): Step => ({
    ui: { ...ui, typing: true, reader: { ...reader, find: text, hit: -1 } },
    requests: [{ type: 'read', id: reader.id, from: reading?.from ?? 0, find: text }],
  })

  switch (key.key) {
    case 'up':
      return at(reader.top - 1, {})
    case 'down':
      return at(reader.top + 1, {})
    case 'pageup':
      return at(reader.top - page, {})
    case 'pagedown':
      return at(reader.top + page, {})
    case 'home':
      return at(0, {})
    case 'end':
      return at(total - page, {})
    case 'left':
      return { ui: { ...ui, reader: null, typing: false }, requests: [{ type: 'unread' }] }
    case 'backspace':
      if (reader.find) return find(reader.find.slice(0, -1))
      return { ui: { ...ui, reader: null, typing: false }, requests: [{ type: 'unread' }] }
    case 'delete':
      return reader.find ? find('') : { ui, requests: [] }
    case 'return': {
      // With nothing looked for, Enter is what it is on a row: what can be done with this item.
      if (!reader.find) return { ui: { ...ui, menu: menuFor(reader.id) }, requests: [] }
      const matches = reading?.find === reader.find ? reading.matches : []
      if (matches.length === 0) return { ui, requests: [] }
      const hit = (reader.hit + 1) % matches.length
      const step = at((matches[hit] as number) - 2, { hit })
      return { ...step, ui: { ...step.ui, typing: false } }
    }
    case 'space':
      // A space is text, in words that are looked for.
      return reader.find ? find(`${reader.find} `) : { ui, requests: [] }
    default:
      return isText(key) ? find(reader.find + key.key) : { ui, requests: [] }
  }
}

/** One key. Returns the next state and what to ask the host for. */
export function press(ui: Ui, model: Model, key: Key, size: Size): Step {
  if (ui.menu) return pressMenu(ui, model, key)
  if (ui.reader) return pressReader(ui, model, key, size)

  const rows = visibleRows(ui, model)
  const row = rows.find((candidate) => candidate.key === ui.cursor)
  const still = { ...ui, typing: false }
  const page = bodyRows(size) - 1
  switch (key.key) {
    case 'up':
      return { ui: moveCursor(still, rows, size, -1), requests: [] }
    case 'down':
      return { ui: moveCursor(still, rows, size, 1), requests: [] }
    case 'pageup':
      return { ui: moveCursor(still, rows, size, -page), requests: [] }
    case 'pagedown':
      return { ui: moveCursor(still, rows, size, page), requests: [] }
    case 'home':
      return { ui: moveCursor(still, rows, size, 'first'), requests: [] }
    case 'end':
      return { ui: moveCursor(still, rows, size, 'last'), requests: [] }
    case 'backspace':
      return ui.query ? search(ui, ui.query.slice(0, -1)) : { ui, requests: [] }
    case 'delete':
      return ui.query ? search(ui, '') : { ui, requests: [] }
  }
  // A space is text, in a search that has begun.
  if (key.key === 'space')
    return ui.query ? search(ui, `${ui.query} `) : { ui: still, requests: [] }
  if (isText(key)) return search(ui, ui.query + key.key)

  if (key.key === 'left') {
    // Out of a search, or out of a node, or up to the node above.
    if (ui.query) return search({ ...ui, typing: false }, '')
    if (!row) return { ui: still, requests: [] }
    if (isNode(row) && ui.open.includes(row.key)) return closeNode(still, row)
    return row.parent
      ? { ui: scrollTo({ ...still, cursor: row.parent }, rows, size), requests: [] }
      : { ui: still, requests: [] }
  }
  if (!row) return { ui: still, requests: [] }
  if (key.key === 'right' || key.key === 'return') {
    // Right opens an item as it opens a node: it shows what is inside. Enter asks what to do with it.
    if (row.type === 'item' && row.item) {
      if (key.key === 'right') return openReader(still, row.item.id)
      if (!model.pinning) return { ui: { ...still, menu: menuFor(row.item.id) }, requests: [] }
      // Opened to pin: Enter pins, and on a pinned item unpins. Only the words on its use are asked for.
      if (row.item.pinned) {
        return {
          ui: still,
          requests: [{ type: 'act', action: 'unpin', id: row.item.id, useFor: '' }],
        }
      }
      if (takesWords(row.item)) {
        return {
          ui: { ...still, menu: { id: row.item.id, at: 0, ask: 'pin', text: '' } },
          requests: [],
        }
      }
      return { ui: still, requests: [{ type: 'act', action: 'pin', id: row.item.id, useFor: '' }] }
    }
    if (row.type === 'more') {
      const parent = rows.find((candidate) => candidate.key === row.parent)
      const from = model.listings[row.parent]?.items.length ?? 0
      return parent?.node
        ? { ui: still, requests: [{ type: 'children', node: parent.key, ...parent.node, from }] }
        : { ui: still, requests: [] }
    }
    if (isNode(row)) {
      const isOpen = ui.open.includes(row.key)
      // Enter opens and closes. Right only opens, then steps inside.
      if (isOpen && key.key === 'return') return closeNode(still, row)
      if (isOpen) return { ui: moveCursor(still, rows, size, 1), requests: [] }
      return openNode(still, model, row)
    }
  }
  return { ui: still, requests: [] }
}

/** The list of actions for an item, opened on its first line. */
function menuFor(id: string): NonNullable<Ui['menu']> {
  return { id, at: 0, ask: null, text: '' }
}

/** A click at a cell of the browser: on a row it moves the cursor there, and on the cursor's row it opens. */
export function click(ui: Ui, model: Model, y: number, size: Size): Step {
  if (ui.menu || ui.reader) return { ui, requests: [] }
  const rows = visibleRows(ui, model)
  const row = rows[ui.top + y - 3]
  if (!row || !canFocus(row)) return { ui, requests: [] }
  if (row.key === ui.cursor) return press(ui, model, { key: 'return' }, size)
  return { ui: { ...ui, cursor: row.key, typing: false }, requests: [] }
}

/**
 * Brings the state in line with what has arrived: a cursor on a row that
 * exists, the session's own instance open at the start, and the reader on the
 * first match of a new search. A host runs it whenever the model changes.
 */
export function settle(ui: Ui, model: Model, size: Size): Step {
  let next = ui
  const requests: Request[] = []
  if (!ui.started && model.instances) {
    // The first look: the session's own instance open, or the only one there is.
    const first =
      model.instances.find((info) => info.instance === model.instance) ??
      (model.instances.length === 1 ? model.instances[0] : undefined)
    const open = first ? [...new Set([...ui.open, `i:${first.instance}`])] : ui.open
    next = { ...ui, started: true, open }
  }
  // A node that is open and has nothing read yet, as after the pane is opened again.
  for (const row of ui.query ? [] : treeRows(next, model)) {
    if (
      row.node &&
      next.open.includes(row.key) &&
      !model.listings[row.key] &&
      (row.count ?? 0) > 0
    ) {
      requests.push({ type: 'children', node: row.key, ...row.node, from: 0 })
    }
  }
  const rows = visibleRows(next, model)
  if (!rows.some((row) => row.key === next.cursor && canFocus(row))) {
    // The cursor's row is gone. While nothing can take it, as during a search, it rests.
    const first = rows.find(canFocus)?.key ?? ''
    if (next.cursor !== first || next.top !== 0) next = { ...next, cursor: first, top: 0 }
  }
  next = scrollTo(next, rows, size)
  const reader = next.reader
  const reading = reader && model.reading?.id === reader.id ? model.reading : null
  if (reader && reading && reading.find === reader.find && reader.find && reader.hit === -1) {
    const hit = reading.matches.findIndex((line) => line >= reader.top)
    const at = hit === -1 ? 0 : hit
    const line = reading.matches[at]
    if (line !== undefined) {
      next = { ...next, reader: { ...reader, hit: at, top: Math.max(0, line - 2) } }
      if (line < reading.from || line >= reading.from + reading.lines.length) {
        requests.push({
          type: 'read',
          id: reader.id,
          from: Math.max(0, line - Math.floor(READ_LINES / 4)),
          find: reader.find,
        })
      }
    }
  }
  return { ui: next, requests }
}

// ---------------------------------------------------------------- drawing

const span = (text: string, style: Omit<Span, 'text'> = {}): Span => ({ text, ...style })

/** Cuts a line of spans to a width, and with `fill` pads it to that width. */
function fit(line: Line, width: number, fill = false): Line {
  const out: Line = []
  let room = width
  for (const part of line) {
    if (room <= 0) break
    const text =
      part.text.length > room ? `${part.text.slice(0, Math.max(0, room - 1))}…` : part.text
    out.push({ ...part, text })
    room -= text.length
  }
  if (fill && room > 0) out.push(span(' '.repeat(room)))
  return out
}

/** Splits text into spans, with every place `find` is in it marked. */
function marked(text: string, find: string, style: Omit<Span, 'text'>): Line {
  const needle = find.trim().toLowerCase()
  if (!needle) return [span(text, style)]
  const out: Line = []
  const lower = text.toLowerCase()
  let from = 0
  for (;;) {
    const at = lower.indexOf(needle, from)
    if (at === -1) break
    if (at > from) out.push(span(text.slice(from, at), style))
    out.push(
      span(text.slice(at, at + needle.length), { color: 'yellow', inverse: true, bold: true }),
    )
    from = at + needle.length
  }
  if (from < text.length) out.push(span(text.slice(from), style))
  return out.length > 0 ? out : [span(text, style)]
}

function drawRow(row: Row, ui: Ui, focused: boolean, width: number): Line {
  const indent = '  '.repeat(row.depth)
  const pointer = focused ? '❯ ' : '  '
  const line: Line = [span(pointer, { color: ACCENT, bold: true }), span(indent)]
  if (row.type === 'note') {
    line.push(span(row.label, { dim: true }))
  } else if (row.type === 'head') {
    line.push(span(row.label, { bold: true, ...(row.color ? { color: row.color } : {}) }))
    if (row.detail) line.push(span(`  ${row.detail}`, { dim: true }))
  } else if (row.type === 'more') {
    line.push(span(row.label, { color: 'cyan' }), span(`  ${row.detail}`, { dim: true }))
  } else if (row.type === 'item' && row.item) {
    const item = row.item
    line.push(
      item.pinned
        ? span('● ', { color: ACCENT })
        : item.attached
          ? span('○ ', { color: 'cyan' })
          : span('  '),
    )
    line.push(...marked(row.label, ui.query, focused ? { bold: true } : {}))
    if (item.warning) line.push(span('  ⚠', { color: 'yellow' }))
    if (row.detail) line.push(span('  '), ...marked(row.detail, ui.query, { dim: true }))
  } else {
    const isOpen = ui.open.includes(row.key)
    line.push(span(isOpen ? '▾ ' : '▸ ', { dim: true }))
    const color = row.type === 'instance' ? 'cyan' : row.type === 'group' ? ACCENT : row.color
    line.push(span(row.label, { bold: row.type !== 'folder', ...(color ? { color } : {}) }))
    if (row.count !== undefined) line.push(span(`  ${row.count}`, { dim: true }))
    if (row.detail) line.push(span(`  ${row.detail}`, { dim: true }))
  }
  const fitted = fit(line, width, focused)
  // The whole row under the cursor is lit as one bar, so it is found at a glance.
  return focused ? fitted.map((part) => ({ ...part, dim: false, inverse: !part.inverse })) : fitted
}

/** Breaks a line into rows of at most `room` characters, at a space where there is one. */
function wrapped(text: string, room: number): string[] {
  const rows: string[] = []
  let rest = text
  while (rest.length > room) {
    const space = rest.lastIndexOf(' ', room)
    const cut = space > room / 2 ? space : room
    rows.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^ /, '')
  }
  rows.push(rest)
  return rows
}

/** A line of a file, as the reader colors it. A conversation's speakers stand out. */
function readerStyle(text: string): Omit<Span, 'text'> {
  if (/^## .* user\b/.test(text)) return { color: 'green', bold: true }
  if (/^## .* assistant\b/.test(text)) return { color: ACCENT, bold: true }
  if (text.startsWith('#')) return { bold: true }
  if (text.startsWith('> ')) return { dim: true }
  if (/^(---|- [a-z ]+: )/.test(text)) return { dim: true }
  return {}
}

function drawReader(ui: Ui, model: Model, size: Size): Line[] {
  const reader = ui.reader as NonNullable<Ui['reader']>
  const reading = model.reading?.id === reader.id ? model.reading : null
  const height = bodyRows(size)
  const width = size.columns
  const lines: Line[] = []
  if (!reading) {
    lines.push([span('  Opening…', { dim: true })])
  } else {
    lines.push(
      fit(
        [span(`  ${reading.title}`, { bold: true }), span(`  ${reading.meta}`, { dim: true })],
        width,
      ),
    )
    const found =
      reader.find && reading.find === reader.find
        ? reading.matches.length === 0
          ? 'no match'
          : `match ${Math.max(1, reader.hit + 1)} of ${reading.matches.length}`
        : reader.find
          ? 'looking…'
          : ''
    lines.push(
      fit(
        [
          span('  Find  ', { color: ACCENT, bold: true }),
          reader.find ? span(`${reader.find}▌`) : span('Type to find in this file', { dim: true }),
          span(found ? `   ${found}` : '', { color: 'yellow' }),
          span(`   line ${Math.min(reading.total, reader.top + 1)} of ${reading.total}`, {
            dim: true,
          }),
        ],
        width,
      ),
    )
    lines.push([span('─'.repeat(width), { dim: true })])
    for (let index = reader.top; lines.length < height && index < reading.total; index++) {
      const text = reading.lines[index - reading.from]
      if (text === undefined) {
        lines.push([span('  …', { dim: true })])
        break
      }
      const style = readerStyle(text)
      // A long line runs on over several rows, broken between words.
      for (const piece of wrapped(text, Math.max(10, width - 6))) {
        if (lines.length >= height) break
        lines.push([span('  '), ...marked(piece, reader.find, style)])
      }
    }
  }
  while (lines.length < height) lines.push([])
  return lines.slice(0, height)
}

function drawMenu(ui: Ui, model: Model, width: number): Line[] {
  const menu = ui.menu
  const item = menu ? findItem(model, menu.id) : undefined
  if (!menu || !item) return []
  const box = Math.min(width - 2, 64)
  const inside = (line: Line): Line => [
    span(' │ ', { color: ACCENT }),
    ...fit(line, box - 4, true),
    span(' │', { color: ACCENT }),
  ]
  const title = ` ${item.label} `.slice(0, box - 4)
  const lines: Line[] = [
    [span(` ╭─${title}${'─'.repeat(Math.max(0, box - 3 - title.length))}╮`, { color: ACCENT })],
  ]
  if (menu.ask !== null) {
    lines.push(
      inside([span('What should Claude use it for? Leaving it empty is fine.', { dim: true })]),
    )
    lines.push(inside([span('Use for: ', { bold: true }), span(`${menu.text}▌`)]))
    lines.push(inside(keys([['Enter', 'confirm']])))
  } else {
    choices(model, item, ui.reader !== null).forEach((choice, index) => {
      const focused = index === menu.at
      lines.push(
        inside([
          span(focused ? '❯ ' : '  ', { color: ACCENT, bold: true }),
          span(choice.label, focused ? { bold: true } : {}),
        ]),
      )
    })
  }
  lines.push([span(` ╰${'─'.repeat(box - 2)}╯`, { color: ACCENT })])
  return lines
}

/** A key and what it does, for the line of keys at the bottom. */
type Hint = readonly [key: string, does: string]

/**
 * A line of keys. It is what a person looks for when they are lost, so it is
 * not dim: each key in the accent color, and what it does in plain text.
 */
function keys(list: readonly Hint[]): Line {
  return list.flatMap(([key, does], index) => [
    ...(index > 0 ? [span(' · ', { dim: true })] : []),
    span(key, { color: ACCENT, bold: true }),
    span(` ${does}`),
  ])
}

function hints(ui: Ui, model: Model, row: Row | undefined): Hint[] {
  const leave: Hint = ['Esc', model.surface === 'pane' ? 'close' : 'back']
  if (ui.menu) {
    return ui.menu.ask !== null
      ? [['Enter', 'confirm'], ['←', 'cancel'], leave]
      : [['↑↓', 'choose'], ['Enter', 'do it'], ['←', 'cancel'], leave]
  }
  if (ui.reader) {
    return [
      ['↑↓ PgUp PgDn', 'scroll'],
      ['type', 'to find'],
      ui.reader.find ? ['Enter', 'next match'] : ['Enter', 'actions'],
      ['←', 'back'],
      leave,
    ]
  }
  // The keys say what they do on the row the cursor is on: a file, or a node of the tree.
  const here: Hint[] =
    row && isNode(row)
      ? [['Enter', ui.open.includes(row.key) ? 'close' : 'open']]
      : row?.type === 'more'
        ? [['Enter', 'show more']]
        : [model.pinning ? ['Enter', 'pin or unpin'] : ['Enter', 'actions'], ['→', 'read']]
  if (ui.query) {
    return [['↑↓', 'move'], ...here, ['Backspace', 'edit'], ['←', 'clear'], leave]
  }
  return [['↑↓', 'move'], ...here, ['←', 'back'], ['type', 'to search'], leave]
}

/** What the browser looks like: exactly `size.rows` lines, none wider than `size.columns`. */
export function draw(ui: Ui, model: Model, size: Size): Line[] {
  const width = Math.max(20, size.columns)
  const height = bodyRows(size)
  const lines: Line[] = []

  const where = model.surface === 'pane' ? ` · ${model.instance}` : ''
  lines.push(
    fit(
      [
        span(' Metaclaude library', { bold: true, color: ACCENT }),
        span(where, { bold: true }),
        ...(model.pinning ? [span(' · pin an item', { bold: true })] : []),
        ...(model.incognito ? [span('  incognito', { color: 'magenta', bold: true })] : []),
        span('     ● ', { color: ACCENT }),
        span('pinned for every session', { dim: true }),
        ...(model.surface === 'pane'
          ? [span('   ○ ', { color: 'cyan' }), span('this session only', { dim: true })]
          : []),
      ],
      width,
    ),
  )
  lines.push(
    fit(
      [
        span(' Search  ', { color: ACCENT, bold: true }),
        ui.query
          ? span(`${ui.query}${ui.reader || ui.menu ? '' : '▌'}`, { bold: true })
          : span('Type to search names and contents of memory, skills and conversations', {
              dim: true,
            }),
      ],
      width,
    ),
  )
  lines.push([span('─'.repeat(width), { dim: true })])

  let body: Line[]
  if (ui.reader) {
    body = drawReader(ui, model, size)
  } else {
    const rows = visibleRows(ui, model)
    body = rows
      .slice(ui.top, ui.top + height)
      .map((row) => drawRow(row, ui, row.key === ui.cursor && !ui.menu, width))
    while (body.length < height) body.push([])
  }
  if (ui.menu) {
    // The menu sits over the lower part of what is behind it.
    const menu = drawMenu(ui, model, width)
    const from = Math.max(0, height - menu.length - 1)
    menu.forEach((line, index) => {
      if (from + index < height) body[from + index] = line
    })
  }
  lines.push(...body)

  const under = ui.reader ? undefined : visibleRows(ui, model).find((row) => row.key === ui.cursor)
  const focused = under?.item
  const about = focused
    ? [focused.display, focused.useFor ? `use for: ${focused.useFor}` : '', focused.warning ?? '']
        .filter(Boolean)
        .join(' · ')
    : ''
  lines.push(
    fit(
      [
        model.status
          ? span(` ${model.status}`, { color: 'green' })
          : span(` ${about}`, focused?.warning ? { color: 'yellow' } : { dim: true }),
      ],
      width,
    ),
  )
  lines.push(fit([span(' '), ...keys(hints(ui, model, under))], width))
  return lines.slice(0, Math.max(size.rows, CHROME_ROWS + 3))
}

// ---------------------------------------------------------------- for hosts

/**
 * The model after the set of attached assets changed: every row that shows
 * one of them says so again, without anything being read anew.
 */
export function withAttached(model: Model, attached: Item[]): Model {
  const flags = new Map(attached.map((item) => [item.id, item]))
  const flag = (item: Item): Item => {
    const now = flags.get(item.id)
    return {
      ...item,
      attached: model.surface === 'pane' ? now !== undefined : false,
      pinned: now?.pinned ?? false,
      useFor: now?.useFor ?? '',
    }
  }
  return {
    ...model,
    attached,
    listings: Object.fromEntries(
      Object.entries(model.listings).map(([key, listing]) => [
        key,
        { ...listing, items: listing.items.map(flag) },
      ]),
    ),
    results: model.results
      ? {
          ...model.results,
          groups: model.results.groups.map((group) => ({ ...group, items: group.items.map(flag) })),
        }
      : null,
  }
}

/** The model without what was read under a node, when the node is closed. */
export function withoutNode(model: Model, node: string): Model {
  return {
    ...model,
    listings: Object.fromEntries(
      Object.entries(model.listings).filter(([key]) => !isUnder(key, node)),
    ),
  }
}

/** One name for a request, so a host can tell that the same one is already on its way. */
export function requestKey(request: Request): string {
  switch (request.type) {
    case 'children':
      return `children ${request.node} ${request.from}`
    case 'read':
      return 'read'
    case 'search':
      return 'search'
    default:
      return `${request.type} ${JSON.stringify(request)}`
  }
}
