// A new session with a conversation attached: the move that
// `mclaude <instance> --attach <conversation>` makes from the shell, from the
// screens. It is offered where a conversation is under the pointer and no
// session runs yet: in the library opened from the first screen, and in
// "Resume a session".
//
// One thing is asked, the instance. The pointer starts on the conversation's
// own, and only instances that may share with it are listed. The folder is
// not asked: the session starts where the conversation ran, as a resume does.
// When that folder is gone it starts in the folder `mclaude` was typed in,
// and the dialog says so before anything starts.

import { Text } from 'ink'
import { useEffect, useState } from 'react'
import { UserError } from '../errors.ts'
import type { Startable } from '../launch/start.ts'
import { type Env, tildePath } from '../paths.ts'
import { printable } from '../table.ts'
import { Dialog, type Row, Rows, useRowFocus } from './components.tsx'
import type { Palette } from './theme.ts'

/** Where the session will start, in a sentence. */
export function startsWhere(conversation: Startable, env: Env): string {
  const here = tildePath(conversation.here, env)
  if (conversation.folder) {
    return `It starts in ${tildePath(conversation.folder, env)}, the folder the conversation ran in.`
  }
  if (conversation.gone) {
    return `The folder the conversation ran in, ${tildePath(conversation.gone, env)}, is gone. It starts in ${here}, the folder you are in.`
  }
  return `It starts in ${here}, the folder you are in.`
}

export function StartView(props: {
  palette: Palette
  env: Env
  /** The conversation, by the ID the library gives it. */
  asset: string
  /** Reads what the dialog shows. It rejects with a `UserError` for something that cannot be attached. */
  startable: (asset: string) => Promise<Startable>
  onStart: (instance: string, conversation: Startable) => void
  onBack: () => void
}) {
  const { palette } = props
  const [conversation, setConversation] = useState<Startable | null>(null)
  const [problem, setProblem] = useState('')
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once for the conversation the dialog is about
  useEffect(() => {
    let live = true
    props.startable(props.asset).then(
      (found) => {
        if (live) setConversation(found)
      },
      (error: unknown) => {
        if (live) setProblem(error instanceof UserError ? error.message : String(error))
      },
    )
    return () => {
      live = false
    }
  }, [props.asset])

  const rows: Row[] = (conversation?.instances ?? []).map((instance) => ({
    key: instance.name,
    label: printable(instance.name),
    description:
      instance.name === conversation?.instance
        ? `${tildePath(instance.folder, props.env)} · the conversation's own`
        : tildePath(instance.folder, props.env),
  }))
  const [focus] = useRowFocus({
    count: rows.length,
    active: true,
    onCancel: props.onBack,
    onChoose: (index) => {
      const chosen = conversation?.instances[index]
      if (conversation && chosen) props.onStart(chosen.name, conversation)
    },
  })

  const left = conversation?.notOffered ?? []
  const subtitle = conversation
    ? [
        `${conversation.display}: ${printable(conversation.label)}`,
        startsWhere(conversation, props.env),
        left.length === 0
          ? 'Choose the instance to start it in.'
          : `Choose the instance to start it in. Not offered: ${left.map((name) => printable(name)).join(', ')}. An isolated instance shares nothing.`,
      ]
    : [problem ? '' : 'Reading the conversation…'].filter(Boolean)
  return (
    <Dialog
      palette={palette}
      title="New session with this attached"
      subtitle={subtitle}
      hints={
        conversation
          ? [
              ['↑/↓', 'to navigate'],
              ['Enter', 'to start'],
              ['Esc', 'to go back'],
            ]
          : [['Esc', 'to go back']]
      }
    >
      {problem ? (
        <Text color={palette.error} wrap="wrap">
          {problem}
        </Text>
      ) : (
        <Rows palette={palette} rows={rows} focus={focus} />
      )}
    </Dialog>
  )
}
