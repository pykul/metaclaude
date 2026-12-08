// One question with a few answers, drawn like Claude Code's own.

import { useInput } from 'ink'
import { useEffect, useState } from 'react'
import type { ChoiceQuestion } from '../screen.ts'
import { printable } from '../table.ts'
import { Dialog, type Row, Rows } from './components.tsx'
import type { Palette } from './theme.ts'

/** How long the dialog ignores the keyboard after it opens, so a key meant for what came before does not answer it. */
const GRACE_MS = 600

export function ChoiceDialog(props: {
  question: ChoiceQuestion
  palette: Palette
  /** Called with the key of the chosen option. Esc gives the first one. */
  onDone: (key: string) => void
}) {
  const { question } = props
  const rows: Row[] = question.options.map((option) => ({
    key: option.key,
    label: printable(option.label),
    ...(option.description ? { description: printable(option.description) } : {}),
  }))
  // Keys typed just before the question appeared are not an answer to it. The
  // keyboard is listened to from the start all the same: that keeps the
  // terminal in the mode where Ctrl+C is a key, and here that key does nothing.
  const [isListening, setListening] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setListening(true), GRACE_MS)
    return () => clearTimeout(timer)
  }, [])
  const [focus, setFocus] = useState(0)
  const last = Math.max(0, rows.length - 1)
  useInput((input, key) => {
    if (!isListening || (key.ctrl && input === 'c')) return
    if (key.escape) return props.onDone(question.options[0]?.key ?? '')
    if (key.upArrow || input === 'k') return setFocus(focus === 0 ? last : focus - 1)
    if (key.downArrow || input === 'j') return setFocus(focus === last ? 0 : focus + 1)
    if (key.return) return props.onDone(question.options[focus]?.key ?? '')
    if (/^[1-9]$/.test(input) && Number(input) - 1 <= last) {
      props.onDone(question.options[Number(input) - 1]?.key ?? '')
    }
  })
  return (
    <Dialog
      palette={props.palette}
      title={printable(question.title)}
      subtitle={question.subtitle.map((line) => printable(line))}
      hints={[
        ['↑/↓', 'to navigate'],
        ['Enter', 'to confirm'],
        ['Esc', `for "${rows[0]?.label ?? ''}"`],
      ]}
    >
      <Rows palette={props.palette} rows={rows} focus={focus} />
    </Dialog>
  )
}
