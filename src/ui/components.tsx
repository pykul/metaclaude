// The building blocks of mclaude's screens, laid out like Claude Code's own
// dialogs: a rule across the top, a bold title, a dim line under it, numbered
// rows with a pointer, and a line of keys at the bottom of the window.

import { Box, Text, useInput, useWindowSize } from 'ink'
import { type ReactNode, useState } from 'react'
import { MARK, type Palette } from './theme.ts'

/**
 * The whole window, less its last line. A screen inside it fills it: what it
 * shows starts at the top, and its line of key hints sits at the bottom.
 * The last line stays free, because a screen as tall as the window is not
 * redrawn in place.
 */
export function Window(props: { children: ReactNode }) {
  const { rows } = useWindowSize()
  return (
    <Box flexDirection="column" minHeight={Math.max(1, rows - 1)}>
      {props.children}
    </Box>
  )
}

/** A key and what it does, for the line of keys at the bottom of a screen. */
export type Hint = readonly [key: string, does: string]

/**
 * The line of keys. It is what a person looks for when they are lost, so it
 * is not dim: each key in the accent color, and what it does in plain text.
 * The library draws its own line the same way, in `browser/core.ts`.
 */
export function Hints(props: { palette: Palette; hints: readonly Hint[] }) {
  return (
    <Text wrap="truncate-end">
      {props.hints.map(([key, does], index) => (
        <Text key={`${key} ${does}`}>
          {index > 0 ? <Text color={props.palette.dim}> · </Text> : null}
          <Text color={props.palette.accent} bold>
            {key}
          </Text>
          {` ${does}`}
        </Text>
      ))}
    </Text>
  )
}

export function Dialog(props: {
  palette: Palette
  title: string
  /** Dim lines under the title. */
  subtitle?: string | readonly string[]
  hints: readonly Hint[]
  children: ReactNode
}) {
  const { columns } = useWindowSize()
  return (
    <Box flexDirection="column" flexGrow={1}>
      <Text wrap="truncate-end">{MARK.rule.repeat(Math.max(columns, 20))}</Text>
      <Box flexDirection="column" paddingLeft={2} paddingRight={1} flexGrow={1}>
        <Text bold>{props.title}</Text>
        {[props.subtitle ?? []].flat().map((line) => (
          <Text key={line} color={props.palette.dim} wrap="wrap">
            {line}
          </Text>
        ))}
        <Box flexDirection="column" marginTop={1} marginBottom={1}>
          {props.children}
        </Box>
        {/* In a window, what is left of it goes here, so the hints are its last line. */}
        <Box flexGrow={1} />
        <Hints palette={props.palette} hints={props.hints} />
      </Box>
    </Box>
  )
}

export interface Row {
  key: string
  label: string
  /** Shown after the label in green, as Claude Code marks the current choice. */
  current?: boolean
  /** Dim text to the right of the label. */
  description?: string
  /** A note under the row, in the warning color. */
  warning?: string
  /** For a checklist: true or false draws a box. Undefined draws none. */
  checked?: boolean
}

const WINDOW = 12

/** Green for the current choice, the focus color under the pointer, the terminal's own otherwise. */
function labelColor(row: Row, focused: boolean, palette: Palette): { color?: string } {
  if (row.current) return { color: palette.success }
  return focused ? { color: palette.focus } : {}
}

/** Numbered rows with a pointer on the focused one. Long lists show a window around the focus. */
export function Rows(props: { palette: Palette; rows: readonly Row[]; focus: number }) {
  const { palette, rows, focus } = props
  // Only rows with something to their right take part in lining up the labels.
  const width = Math.max(
    0,
    ...rows.filter((row) => row.description).map((row) => row.label.length + (row.current ? 2 : 0)),
  )
  const first = Math.max(0, Math.min(focus - Math.floor(WINDOW / 2), rows.length - WINDOW))
  const shown = rows.slice(first, first + WINDOW)
  const below = rows.length - first - shown.length
  return (
    <Box flexDirection="column">
      {first > 0 ? (
        <Text color={palette.dim}>
          {'  '}
          {MARK.more.up} {first} more
        </Text>
      ) : null}
      {shown.map((row, offset) => {
        const index = first + offset
        const focused = index === focus
        const box =
          row.checked === undefined ? '' : `${row.checked ? MARK.checked : MARK.unchecked} `
        const pad = ' '.repeat(Math.max(0, width - row.label.length - (row.current ? 2 : 0)))
        return (
          <Box key={row.key} flexDirection="column">
            <Text wrap="truncate-end">
              <Text color={palette.focus}>{focused ? MARK.pointer : ' '}</Text>{' '}
              <Text color={palette.dim}>{`${index + 1}.`.padEnd(4)}</Text>
              <Text color={row.checked ? palette.success : palette.dim}>{box}</Text>
              <Text {...labelColor(row, focused, palette)}>
                {row.label}
                {row.current ? ` ${MARK.current}` : ''}
              </Text>
              {pad}
              {row.description ? <Text color={palette.dim}>{`  ${row.description}`}</Text> : null}
            </Text>
            {row.warning ? (
              <Text color={palette.warning} wrap="wrap">
                {`      ${MARK.warning} ${row.warning}`}
              </Text>
            ) : null}
          </Box>
        )
      })}
      {below > 0 ? (
        <Text color={palette.dim}>
          {'  '}
          {MARK.more.down} {below} more
        </Text>
      ) : null}
    </Box>
  )
}

/**
 * Moves a focus through `count` rows with the arrow keys, j and k, or a
 * number, as Claude Code's lists do. Enter and a number choose a row.
 */
export function useRowFocus(options: {
  count: number
  initial?: number
  active: boolean
  onChoose: (index: number) => void
  onToggle?: (index: number) => void
  onCancel: () => void
}): [number, (index: number) => void] {
  const [focus, setFocus] = useState(options.initial ?? 0)
  const last = Math.max(0, options.count - 1)
  const current = Math.min(focus, last)
  useInput(
    (input, key) => {
      if (key.escape) return options.onCancel()
      if (key.upArrow || input === 'k') return setFocus(current === 0 ? last : current - 1)
      if (key.downArrow || input === 'j') return setFocus(current === last ? 0 : current + 1)
      if (key.return) return options.onChoose(current)
      if (input === ' ' && options.onToggle) return options.onToggle(current)
      if (/^[1-9]$/.test(input)) {
        const index = Number(input) - 1
        if (index > last) return
        setFocus(index)
        // In a checklist a number only moves. In a plain list it chooses, as in Claude Code.
        if (!options.onToggle) options.onChoose(index)
      }
    },
    { isActive: options.active },
  )
  return [current, setFocus]
}

/** One line of text entry with a block cursor, like Claude Code's prompt. */
export function TextField(props: {
  palette: Palette
  label: string
  value: string
  onChange: (value: string) => void
  onSubmit: (value: string) => void
  onCancel: () => void
  note?: string
  error?: string
}) {
  const [cursor, setCursor] = useState(props.value.length)
  const position = Math.min(cursor, props.value.length)
  useInput((input, key) => {
    if (key.escape) return props.onCancel()
    if (key.return) return props.onSubmit(props.value)
    if (key.leftArrow) return setCursor(Math.max(0, position - 1))
    if (key.rightArrow) return setCursor(Math.min(props.value.length, position + 1))
    if (key.home || (key.ctrl && input === 'a')) return setCursor(0)
    if (key.end || (key.ctrl && input === 'e')) return setCursor(props.value.length)
    if (key.ctrl && input === 'u') {
      props.onChange('')
      return setCursor(0)
    }
    if (key.backspace || key.delete) {
      if (position === 0) return
      props.onChange(props.value.slice(0, position - 1) + props.value.slice(position))
      return setCursor(position - 1)
    }
    if (key.ctrl || key.meta || key.tab || key.upArrow || key.downArrow) return
    // Typed or pasted text. Control characters have no place in a name or a path.
    const text = [...input]
      .filter((character) => character >= ' ' && character !== '\u007f')
      .join('')
    if (text.length === 0) return
    props.onChange(props.value.slice(0, position) + text + props.value.slice(position))
    setCursor(position + text.length)
  })
  const before = props.value.slice(0, position)
  const at = props.value.slice(position, position + 1) || ' '
  const after = props.value.slice(position + 1)
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={props.palette.dim}>{`${props.label}  `}</Text>
        {MARK.pointer} {before}
        <Text inverse>{at}</Text>
        {after}
      </Text>
      {props.error ? (
        <Text
          color={props.palette.error}
        >{`${' '.repeat(props.label.length + 4)}${props.error}`}</Text>
      ) : props.note ? (
        <Text
          color={props.palette.dim}
        >{`${' '.repeat(props.label.length + 4)}${props.note}`}</Text>
      ) : null}
    </Box>
  )
}
