// The launcher's side of the browser: what the instances hold, as a tree
// with a reader and a search. All of its behavior is in the plugin's
// `browser/core.ts`, which the pane inside a session runs too, so the two
// look and work the same. This file hands it keys, fetches what it asks for
// and paints its rows with Ink.

import { Box, Text, useInput, useStdout } from 'ink'
import { useEffect, useRef, useState } from 'react'
import {
  draw,
  EMPTY_MODEL,
  type InstanceInfo,
  type Item,
  type Key,
  type Listing,
  type Model,
  press,
  type Reading,
  type Request,
  type SearchGroup,
  type Span,
  START,
  settle,
  type Ui,
  withAttached,
  withoutNode,
} from '../../plugin/hooks/browser/core.ts'
import { UserError } from '../errors.ts'

/** What the browser reads and does, in the launcher. */
export interface BrowserServices {
  /** The instances with what each holds, and what is pinned. */
  tree: () => Promise<{ instances: InstanceInfo[]; pinned: Item[] }>
  children: (request: {
    instance: string
    kind: string
    folder: string
    from: number
  }) => Promise<Listing>
  read: (id: string, from: number, find: string) => Promise<Reading>
  /** One part of a search: the small files, or the conversations. In one instance only, when it is named. */
  search: (
    query: string,
    part: 'quick' | 'conversations',
    instance?: string,
  ) => Promise<{ groups: SearchGroup[]; note: string }>
  /** Pins, unpins, archives or summarizes, and returns a line that says what happened. */
  act: (action: string, id: string, useFor: string) => Promise<string>
}

const FIND_DELAY_MS = 120
const SEARCH_DELAY_MS = 250

function Painted(props: { span: Span }) {
  const { span } = props
  const color = span.color
  return (
    <Text
      {...(color ? { color } : {})}
      {...(span.bold ? { bold: true } : {})}
      {...(span.dim ? { dimColor: true } : {})}
      {...(span.inverse ? { inverse: true } : {})}
    >
      {span.text}
    </Text>
  )
}

export function BrowserView(props: {
  services: BrowserServices
  onBack: () => void
  /**
   * Resumes the conversation behind an asset, which ends the screen. When it
   * is left out, the browser does not offer it. It throws a `UserError` for a
   * conversation that cannot be resumed.
   */
  onResume?: (asset: string) => void
  /**
   * Asks where to start a new session with a conversation attached. When it
   * is left out, the browser does not offer it.
   */
  onStart?: (asset: string) => void
  /** Opened to pin: Enter on an item pins it, or unpins it. */
  pinning?: boolean
  /**
   * True while another view stands in front of this one. It then takes no key
   * and draws nothing, and is as it was when it comes back.
   */
  paused?: boolean
}) {
  const { services } = props
  // The terminal's size, when the output is a terminal.
  const stdout = useStdout().stdout as unknown as
    | {
        columns?: number
        rows?: number
        on: (event: 'resize', listener: () => void) => void
        off: (event: 'resize', listener: () => void) => void
      }
    | undefined
  const [size, setSize] = useState({ columns: stdout?.columns ?? 100, rows: stdout?.rows ?? 30 })
  const [model, setModel] = useState<Model>({
    ...EMPTY_MODEL,
    surface: 'screen',
    ...(props.onResume ? { resume: true } : {}),
    ...(props.onStart ? { start: true } : {}),
    ...(props.pinning ? { pinning: true } : {}),
  })
  const [ui, setUi] = useState<Ui>(START)
  // The newest of each, for work that finishes later.
  const latest = useRef({ model, ui, search: 0, read: 0 })
  latest.current.model = model
  latest.current.ui = ui
  const timers = useRef<{
    search?: ReturnType<typeof setTimeout>
    read?: ReturnType<typeof setTimeout>
  }>({})
  const pending = useRef(new Set<string>())

  const change = (update: (model: Model) => Model) => {
    latest.current.model = update(latest.current.model)
    setModel(latest.current.model)
  }
  const say = (error: unknown) =>
    change((now) => ({
      ...now,
      status: error instanceof UserError ? error.message : String(error),
    }))

  const loadTree = () =>
    services
      .tree()
      .then(
        ({ instances, pinned }) => change((now) => withAttached({ ...now, instances }, pinned)),
        say,
      )

  const fulfil = (requests: readonly Request[]) => {
    for (const request of requests) {
      switch (request.type) {
        case 'children': {
          const name = `${request.node} ${request.from}`
          if (pending.current.has(name)) break
          pending.current.add(name)
          services
            .children(request)
            .then((listing) =>
              change((now) => ({ ...now, listings: { ...now.listings, [request.node]: listing } })),
            )
            .catch(say)
            .finally(() => pending.current.delete(name))
          break
        }
        case 'forget':
          change((now) => withoutNode(now, request.node))
          break
        case 'unread':
          change((now) => ({ ...now, reading: null }))
          break
        case 'read': {
          const turn = ++latest.current.read
          clearTimeout(timers.current.read)
          timers.current.read = setTimeout(() => {
            services.read(request.id, request.from, request.find).then((reading) => {
              // A later request has taken its place.
              if (turn === latest.current.read) change((now) => ({ ...now, reading }))
            }, say)
          }, FIND_DELAY_MS)
          break
        }
        case 'search': {
          const turn = ++latest.current.search
          const query = request.query
          clearTimeout(timers.current.search)
          change((now) => ({ ...now, results: { query, groups: [], busy: true, note: '' } }))
          timers.current.search = setTimeout(async () => {
            try {
              const quick = await services.search(query, 'quick')
              if (turn !== latest.current.search) return
              change((now) => ({
                ...now,
                results: { query, groups: quick.groups, busy: true, note: '' },
              }))
              const slow = await services.search(query, 'conversations')
              if (turn !== latest.current.search) return
              change((now) => ({
                ...now,
                results: {
                  query,
                  groups: [...quick.groups, ...slow.groups],
                  busy: false,
                  note: [quick.note, slow.note].filter(Boolean).join(' '),
                },
              }))
            } catch (error) {
              say(error)
            }
          }, SEARCH_DELAY_MS)
          break
        }
        case 'act':
          if (request.action === 'resume') {
            try {
              props.onResume?.(request.id)
            } catch (error) {
              say(error)
            }
            break
          }
          if (request.action === 'start') {
            props.onStart?.(request.id)
            break
          }
          change((now) => ({ ...now, status: 'Working…' }))
          services.act(request.action, request.id, request.useFor).then((status) => {
            change((now) => ({ ...now, status }))
            // A new summary or a pin changes what the tree shows.
            change((now) => ({ ...now, listings: {} }))
            void loadTree()
          }, say)
          break
      }
    }
  }

  // Read once when the view opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the services do not change while the view is open
  useEffect(() => {
    void loadTree()
    const resize = () => setSize({ columns: stdout?.columns ?? 100, rows: stdout?.rows ?? 30 })
    stdout?.on('resize', resize)
    return () => {
      stdout?.off('resize', resize)
      clearTimeout(timers.current.search)
      clearTimeout(timers.current.read)
    }
  }, [])

  // Whatever arrives may move the cursor or call for more.
  const room = { columns: size.columns, rows: Math.max(8, size.rows - 1) }
  // biome-ignore lint/correctness/useExhaustiveDependencies: settle reads the newest state itself
  useEffect(() => {
    const step = settle(latest.current.ui, latest.current.model, room)
    if (JSON.stringify(step.ui) !== JSON.stringify(latest.current.ui)) setUi(step.ui)
    fulfil(step.requests)
  }, [model, ui, room.columns, room.rows])

  const send = (key: Key) => {
    const now = latest.current
    const step = press(now.ui, { ...now.model, status: '' }, key, room)
    if (now.model.status) change((current) => ({ ...current, status: '' }))
    latest.current.ui = step.ui
    setUi(step.ui)
    fulfil(step.requests)
  }

  useInput(
    (input, key) => takeKey(input, key),
    // Another view is in front: the keys are its own.
    { isActive: !props.paused },
  )
  const takeKey = (input: string, key: Parameters<Parameters<typeof useInput>[0]>[1]) => {
    if (key.escape) {
      // Esc takes one step back: out of a menu, a file or a search, then out of the view.
      const now = latest.current.ui
      if (now.menu) return send({ key: 'escape' })
      if (now.reader || now.query) return send({ key: 'left' })
      return props.onBack()
    }
    if (key.upArrow) return send({ key: 'up' })
    if (key.downArrow) return send({ key: 'down' })
    if (key.leftArrow) return send({ key: 'left' })
    if (key.rightArrow) return send({ key: 'right' })
    if (key.return) return send({ key: 'return' })
    if (key.pageUp) return send({ key: 'pageup' })
    if (key.pageDown) return send({ key: 'pagedown' })
    if (key.home) return send({ key: 'home' })
    if (key.end) return send({ key: 'end' })
    // Most terminals send the same code for Backspace as Ink reads for Delete.
    if (key.backspace || key.delete) return send({ key: 'backspace' })
    if (key.tab || key.ctrl || key.meta) return
    // A paste arrives as one input of several characters.
    for (const char of input) send({ key: char === ' ' ? 'space' : char })
  }

  if (props.paused) return null
  const lines = draw(ui, model, room)
  return (
    <Box flexDirection="column">
      {lines.map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a line is its place on the screen
        <Text key={index} wrap="truncate-end">
          {line.length === 0 ? ' ' : null}
          {line.map((span, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a span is its place in the line
            <Painted key={at} span={span} />
          ))}
        </Text>
      ))}
    </Box>
  )
}
