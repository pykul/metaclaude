// Resume a session of an instance: its sessions, newest first. Enter goes
// back into one, in the folder it ran in. The right arrow opens the two things
// that can be done with one: go back into it, or start a new session with it
// attached, which is the shorter session with the long one to ask.
//
// Typing searches the instance's conversations, by name, by ID and by what
// was said in them: the same search the browser runs. So a session is found
// by what it was about, even when its name says nothing. The browser itself
// searches every instance at once, and can resume what it finds.

import { Box, Text, useInput, useWindowSize } from 'ink'
import { useEffect, useRef, useState } from 'react'
import type { Item } from '../../plugin/hooks/browser/core.ts'
import { formatSize } from '../assets/resolve.ts'
import { UserError } from '../errors.ts'
import type { RecentSession } from '../sessions/recent.ts'
import { clip, clipStart, printable, timeAgo } from '../table.ts'
import { type Row as Choice, Dialog, Rows } from './components.tsx'
import type { ScreenServices } from './InstancesApp.tsx'
import { MARK } from './theme.ts'

const PAGE = 40
const SEARCH_DELAY_MS = 250

/** A row of the list: a session, or the row that reads on. */
type Row =
  | { kind: 'session'; key: string; session: RecentSession }
  | { kind: 'found'; key: string; item: Item }
  | { kind: 'older'; key: string }

export function ResumeView(props: {
  services: ScreenServices
  /** The instance whose sessions are listed. */
  instance: string
  /** The lines above this view, which leave less room for the list. */
  linesAbove: number
  onResume: (sessionId: string) => void
  /** Asks where to start a new session with a conversation attached, named as the library names it. */
  onStart: (asset: string) => void
  onBack: () => void
  /** True while another view stands in front of this one. It then takes no key and draws nothing. */
  paused?: boolean
}) {
  const { services } = props
  const { palette } = services
  const window = useWindowSize()
  const room = Math.max(40, window.columns - 3)

  const [sessions, setSessions] = useState<RecentSession[]>([])
  const [next, setNext] = useState<number | null>(0)
  const [reading, setReading] = useState(true)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; items: Item[]; note: string } | null>(null)
  const [searching, setSearching] = useState(false)
  const [problem, setProblem] = useState('')
  const [focus, setFocus] = useState(0)
  const [top, setTop] = useState(0)
  // The row of the two choices the pointer is on, while the right arrow has them open.
  const [menu, setMenu] = useState<number | null>(null)
  const turn = useRef(0)

  const readOn = (from: number) => {
    setReading(true)
    services
      .sessions(from, PAGE, props.instance)
      .then(
        (page) => {
          setSessions((known) => (from === 0 ? page.rows : [...known, ...page.rows]))
          setNext(page.next)
        },
        (error: unknown) => setProblem(String((error as Error).message ?? error)),
      )
      .finally(() => setReading(false))
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list is read once when the view opens
  useEffect(() => readOn(0), [])

  // A search starts a moment after the last key, and a later one takes its place.
  useEffect(() => {
    const wanted = query.trim()
    const mine = ++turn.current
    if (wanted === '') {
      setFound(null)
      setSearching(false)
      return
    }
    setSearching(true)
    const timer = setTimeout(() => {
      services.browser.search(wanted, 'conversations', props.instance).then(
        (result) => {
          if (mine !== turn.current) return
          const items = result.groups.flatMap((group) => group.items)
          const more = result.groups.some((group) => group.more)
          setFound({
            query: wanted,
            items,
            note: [result.note, more ? 'There are more. Type more to narrow it down.' : '']
              .filter(Boolean)
              .join(' '),
          })
          setSearching(false)
        },
        (error: unknown) => {
          if (mine !== turn.current) return
          setProblem(String((error as Error).message ?? error))
          setSearching(false)
        },
      )
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [query, services, props.instance])

  const asked = query.trim() !== ''
  const rows: Row[] = asked
    ? (found?.items ?? []).map((item) => ({ kind: 'found', key: item.id, item }))
    : [
        ...sessions.map(
          (session): Row => ({
            kind: 'session',
            key: `${session.instance}/${session.sessionId}`,
            session,
          }),
        ),
        ...(next !== null && sessions.length > 0 ? [{ kind: 'older', key: 'older' } as Row] : []),
      ]
  const last = Math.max(0, rows.length - 1)
  const at = Math.min(focus, last)

  // The list gets what the window has left after the lines around it, with room
  // kept for the two "more" lines and a line of status. A found conversation takes two lines.
  const perRow = asked ? 2 : 1
  const capacity = Math.max(3, Math.floor((window.rows - props.linesAbove - 14) / perRow))
  const first = Math.max(0, Math.min(Math.max(top, at - capacity + 1), at, rows.length - capacity))
  const shown = rows.slice(first, first + capacity)
  const move = (to: number) => {
    const index = Math.max(0, Math.min(last, to))
    setFocus(index)
    setTop(Math.max(0, Math.min(Math.max(first, index - capacity + 1), index)))
  }

  const choose = () => {
    const row = rows[at]
    if (!row) return
    if (row.kind === 'older') {
      if (next !== null && !reading) readOn(next)
      return
    }
    try {
      if (row.kind === 'session') props.onResume(row.session.sessionId)
      else props.onResume(services.resumable(row.item.id).sessionId)
    } catch (error) {
      setProblem(error instanceof UserError ? error.message : String(error))
    }
  }
  /** The conversation under the pointer, named as the library names it. Null on the row that reads on. */
  const assetUnderPointer = (): string | null => {
    const row = rows[at]
    if (!row || row.kind === 'older') return null
    return row.kind === 'session'
      ? `${row.session.instance}/transcript/${row.session.sessionId}`
      : row.item.id
  }

  useInput(
    (input, key) => takeKey(input, key),
    // Another view is in front: the keys are its own.
    { isActive: !props.paused },
  )
  const takeKey = (input: string, key: Parameters<Parameters<typeof useInput>[0]>[1]) => {
    setProblem('')
    if (menu !== null) {
      // The two choices for one conversation. Esc and the left arrow go back to the list.
      if (key.escape || key.leftArrow) return setMenu(null)
      if (key.upArrow || key.downArrow) return setMenu(menu === 0 ? 1 : 0)
      const picked = key.return ? menu : input === '1' ? 0 : input === '2' ? 1 : null
      if (picked === null) return
      setMenu(null)
      if (picked === 0) return choose()
      const asset = assetUnderPointer()
      if (asset) props.onStart(asset)
      return
    }
    if (key.rightArrow) {
      if (assetUnderPointer() !== null) setMenu(0)
      return
    }
    if (key.escape) {
      // Esc takes one step back: out of the search, then out of the view.
      if (query !== '') {
        setQuery('')
        return move(0)
      }
      return props.onBack()
    }
    if (key.upArrow) return move(at - 1)
    if (key.downArrow) return move(at + 1)
    if (key.pageUp) return move(at - capacity)
    if (key.pageDown) return move(at + capacity)
    if (key.home) return move(0)
    if (key.end) return move(last)
    if (key.return) return choose()
    if (key.backspace || key.delete) {
      setQuery(query.slice(0, -1))
      return move(0)
    }
    if (key.ctrl && input === 'u') {
      setQuery('')
      return move(0)
    }
    if (key.ctrl || key.meta || key.tab) return
    const text = [...input].filter((character) => character >= ' ' && character !== '\u007f')
    if (text.length === 0) return
    setQuery(query + text.join(''))
    move(0)
  }
  if (props.paused) return null

  const now = services.now().getTime()
  const whens = sessions.map((session) => timeAgo(session.lastActive, now))
  // The names that more than one session in the list has.
  const twins = new Set(
    sessions
      .map((session) => session.label)
      .filter((label, index, labels) => labels.indexOf(label) !== index),
  )
  const whenWidth = Math.max(8, ...whens.map((when) => when.length))
  // A folder that is gone says so: the session will resume somewhere else.
  const folderOf = (session: RecentSession) =>
    session.folderGone ? `${session.folder} (gone)` : session.folder
  const folderWidth = Math.min(
    Math.max(0, ...sessions.map((session) => folderOf(session).length)),
    Math.max(12, Math.floor(room * 0.3)),
  )
  // The pointer, the time and the folder take their columns. The name gets the rest.
  const labelWidth = Math.max(16, room - (2 + whenWidth + 2 + 2 + folderWidth))

  const status = problem
    ? { text: problem, color: palette.error }
    : asked
      ? searching
        ? { text: 'Searching every conversation…', color: palette.dim }
        : rows.length === 0
          ? { text: `Nothing says "${printable(query.trim())}".`, color: palette.warning }
          : { text: found?.note ?? '', color: palette.dim }
      : reading
        ? { text: 'Reading your sessions…', color: palette.dim }
        : rows.length === 0
          ? {
              text: `"${printable(props.instance)}" has no session to go back to yet.`,
              color: palette.warning,
            }
          : { text: '', color: palette.dim }

  if (menu !== null) {
    const row = rows[at]
    const name =
      row?.kind === 'session' ? row.session.label : row?.kind === 'found' ? row.item.label : ''
    const choices: Choice[] = [
      { key: 'resume', label: 'Resume it', description: 'go back into this conversation' },
      {
        key: 'start',
        label: 'New session with this attached',
        description: 'a fresh session that can look things up in it',
      },
    ]
    return (
      <Dialog
        palette={palette}
        title={printable(name)}
        subtitle={`A session of "${printable(props.instance)}".`}
        hints={[
          ['↑↓', 'move'],
          ['Enter', 'choose'],
          ['←', 'back to the list'],
        ]}
      >
        <Rows palette={palette} rows={choices} focus={menu} />
      </Dialog>
    )
  }

  return (
    <Dialog
      palette={palette}
      title={`Resume a session in "${printable(props.instance)}"`}
      subtitle="Newest first. Enter resumes one in the folder it ran in. → starts a new session with it attached."
      hints={[
        ['↑↓', 'move'],
        ['Enter', 'resume'],
        ['→', 'new session with it attached'],
        asked ? ['Esc', 'clear the search'] : ['Esc', 'back'],
      ]}
    >
      <Text wrap="truncate-end">
        <Text color={palette.accent} bold>
          Search{'  '}
        </Text>
        {query === '' ? (
          <Text color={palette.dim}>Type to search names, IDs and what was said</Text>
        ) : (
          <Text>
            {printable(query)}
            <Text inverse> </Text>
          </Text>
        )}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {first > 0 ? (
          <Text color={palette.dim}>
            {'  '}
            {MARK.more.up} {first} more
          </Text>
        ) : null}
        {shown.map((row, offset) => {
          const focused = first + offset === at
          const pointer = <Text color={palette.focus}>{focused ? MARK.pointer : ' '} </Text>
          if (row.kind === 'older') {
            return (
              <Text key={row.key} wrap="truncate-end">
                {pointer}
                <Text color={focused ? palette.focus : palette.dim}>
                  {reading ? 'Reading older sessions…' : 'Show older sessions'}
                </Text>
              </Text>
            )
          }
          if (row.kind === 'found') {
            const { item } = row
            return (
              <Box key={row.key} flexDirection="column">
                <Text wrap="truncate-end">
                  {pointer}
                  <Text color={palette.dim}>{item.date.padEnd(10)}</Text>
                  {'  '}
                  <Text bold {...(focused ? { color: palette.focus } : {})}>
                    {printable(item.label)}
                  </Text>
                  {item.warning ? (
                    <Text color={palette.warning}>{`  ${MARK.warning} ${item.warning}`}</Text>
                  ) : null}
                </Text>
                <Text color={palette.dim} wrap="truncate-end">
                  {' '.repeat(2 + 10 + 2)}
                  {printable(item.match ?? '')}
                </Text>
              </Box>
            )
          }
          const { session } = row
          const when = timeAgo(session.lastActive, now)
          // Two conversations can have one name, as after one was sent to the
          // background and the person went on in both. Its branch and its size
          // tell them apart, as in Claude Code's own list.
          const detail = twins.has(session.label)
            ? [session.branch, formatSize(session.size)].filter(Boolean).join(' · ')
            : ''
          const nameWidth = detail ? Math.max(8, labelWidth - detail.length - 2) : labelWidth
          const name = clip(session.label, nameWidth)
          const gap = ' '.repeat(
            Math.max(0, labelWidth - name.length - (detail ? detail.length + 2 : 0)),
          )
          return (
            <Text key={row.key} wrap="truncate-end">
              {pointer}
              <Text color={palette.dim}>{when.padEnd(whenWidth)}</Text>
              {'  '}
              <Text bold {...(focused ? { color: palette.focus } : {})}>
                {printable(name)}
              </Text>
              {detail ? <Text color={palette.dim}>{`  ${printable(detail)}`}</Text> : null}
              {gap}
              {'  '}
              <Text color={session.folderGone ? palette.warning : palette.dim}>
                {printable(clipStart(folderOf(session), folderWidth))}
              </Text>
            </Text>
          )
        })}
        {rows.length - first - shown.length > 0 ? (
          <Text color={palette.dim}>
            {'  '}
            {MARK.more.down} {rows.length - first - shown.length} more
          </Text>
        ) : null}
      </Box>
      {status.text ? (
        <Box marginTop={rows.length > 0 ? 1 : 0}>
          <Text color={status.color} wrap="wrap">
            {status.text}
          </Text>
        </Box>
      ) : null}
    </Dialog>
  )
}
