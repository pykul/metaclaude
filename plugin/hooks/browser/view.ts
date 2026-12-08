// The pane's side of the browser. Claude Code runs this file where it draws,
// so a key moves the cursor at once, with no trip to the plugin's hooks. All
// behavior is in `core.ts`, which the launcher's screen runs too. This file
// hands it keys and clicks, paints its rows, and posts what it asks for to the
// hooks module, which runs the mclaude binary and answers with new props.
import type { ClientModule, JsonValue } from 'claude-code'
import {
  click,
  draw,
  EMPTY_MODEL,
  type Line,
  type Model,
  press,
  type Request,
  type Size,
  START,
  settle,
  type Ui,
} from './core'

export type BrowserProps = {
  model: Model
  /** Where the person was when the pane was last open. */
  ui: Ui | null
  /** The number of the last request the hooks module has taken. */
  seen: number
  /**
   * Counts how often /mclaude has opened the library. A new number means a
   * new opening: the pane then starts from `ui`, and not from where its own
   * state was when the library was last closed.
   */
  opening: number
  /** The room the pane gave, for before the first layout. */
  columns: number
  rows: number
}

/** One request with its number, so that none is done twice and none is lost. */
export type Numbered = { n: number; request: Request }

/** What the browser posts: the requests still open, and where the person is. */
export type BrowserPost = { requests: Numbered[]; ui: Ui }

/** Where the person is, the status line they have already read, and which opening this is. */
type State = { ui: Ui; read: string; opening: number }

// One post goes out per frame, and a later one replaces an earlier one that
// has not left. So every post carries all requests not yet taken, and the
// hooks module says in `seen` how far it got.
let outbox: Numbered[] = []
let counter = 0
let resend: (() => void) | null = null

const RESEND_MS = 300

const Browser: ClientModule<JsonValue, State> = (given, surface) => {
  const { Box, Text } = surface.elements
  // The props are this plugin's own: the hooks module builds them as BrowserProps.
  const props = given as unknown as BrowserProps | null
  const model = props?.model ?? EMPTY_MODEL
  const size: Size = {
    columns: surface.columns || props?.columns || 100,
    rows: surface.rows || props?.rows || 30,
  }
  const opening = props?.opening ?? 0
  // Esc closes the library whatever is open in it, and Claude Code may keep
  // this module's state until the next opening. A file that was being read, a
  // list of actions or a search would then be back in front of the tree, with
  // no pointer to move. So each opening starts from what the hooks module hands
  // over, which is the tree as it was left.
  const kept = surface.state && surface.state.opening === opening ? surface.state : null
  // A new opening starts the numbers again, as its hooks module did.
  if (!kept && (props?.seen ?? 0) === 0) {
    outbox = []
    counter = 0
  }
  outbox = outbox.filter((entry) => entry.n > (props?.seen ?? 0))

  const current = (): Ui => kept?.ui ?? props?.ui ?? START
  // A line about the last action stays until the next key.
  const read = kept?.read ?? ''
  const shown: Model = model.status && model.status === read ? { ...model, status: '' } : model
  const send = (ui: Ui, requests: readonly Request[]) => {
    for (const request of requests) {
      // A request for the same thing that has not been taken yet is not asked twice.
      const same = JSON.stringify(request)
      if (!outbox.some((entry) => JSON.stringify(entry.request) === same)) {
        outbox.push({ n: ++counter, request })
      }
    }
    const post: BrowserPost = { requests: outbox, ui }
    surface.post(post as never)
  }

  if (!kept) {
    // Once for an opening: what was not taken is posted again until it is.
    resend?.()
    resend = surface.every(RESEND_MS, () => {
      if (outbox.length > 0) surface.post({ requests: outbox, ui: current() } as never)
    })
  }
  // Set again on every call, so that they see the newest props.
  surface.onKey((event) => {
    const step = press(
      current(),
      model,
      {
        key: event.key,
        ...(event.ctrl ? { ctrl: true } : {}),
        ...(event.meta ? { meta: true } : {}),
      },
      size,
    )
    surface.setState({ ui: step.ui, read: model.status, opening })
    send(step.ui, step.requests)
  })
  surface.onPointer((event) => {
    if (event.type !== 'down') return
    const step = click(current(), model, event.y, size)
    surface.setState({ ui: step.ui, read: model.status, opening })
    send(step.ui, step.requests)
  })

  // Whatever has arrived may move the cursor or call for more.
  const settled = settle(current(), model, size)
  // Compared by what it holds: setting an equal state again and again would unmount the module.
  if (!kept || JSON.stringify(settled.ui) !== JSON.stringify(kept.ui)) {
    surface.setState({ ui: settled.ui, read, opening })
  }
  if (settled.requests.length > 0) send(settled.ui, settled.requests)

  const paint = (line: Line) =>
    Text({
      wrap: 'truncate-end',
      children:
        line.length === 0
          ? [' ']
          : line.map((part) =>
              Text({
                ...(part.color ? { color: part.color } : {}),
                ...(part.bold ? { bold: true } : {}),
                ...(part.dim ? { dimColor: true } : {}),
                ...(part.inverse ? { inverse: true } : {}),
                children: [part.text],
              }),
            ),
    })
  return Box({ flexDirection: 'column', children: draw(settled.ui, shown, size).map(paint) })
}

export default Browser
