// Which instances share. A pin puts content of one instance into the
// sessions of another, which can cross a boundary that matters: a personal
// login and an enterprise one, or two cloud accounts. An instance that does
// not share is isolated: nothing of it reaches the others, and nothing of theirs reaches it.

import { useState } from 'react'
import type { Config } from '../instances/config.ts'
import { type Env, tildePath } from '../paths.ts'
import { Dialog, type Row, Rows, useRowFocus } from './components.tsx'
import type { Palette } from './theme.ts'

export function SharingView(props: {
  palette: Palette
  env: Env
  config: Config
  /** Called with the names of the instances that share nothing. */
  onSave: (isolated: ReadonlySet<string>) => void
  onBack: () => void
}) {
  const { config } = props
  const [isolated, setIsolated] = useState<ReadonlySet<string>>(
    () => new Set(config.instances.filter((instance) => instance.isolated).map((i) => i.name)),
  )
  const rows: Row[] = config.instances.map((instance) => ({
    key: instance.name,
    label: instance.name,
    description: tildePath(instance.configDir, props.env),
    checked: !isolated.has(instance.name),
  }))
  const [focus] = useRowFocus({
    count: rows.length,
    active: true,
    onCancel: props.onBack,
    onToggle: (index) => {
      const name = config.instances[index]?.name
      if (!name) return
      const next = new Set(isolated)
      if (!next.delete(name)) next.add(name)
      setIsolated(next)
    },
    onChoose: () => props.onSave(isolated),
  })
  return (
    <Dialog
      palette={props.palette}
      title="Which instances share?"
      subtitle={[
        'A selected instance lets the others attach its conversations, memory and skills, and may attach theirs.',
        'Deselect one to isolate it, such as an enterprise login whose content must not reach a personal one.',
      ]}
      hints={[
        ['↑/↓', 'to navigate'],
        ['Space', 'to select'],
        ['Enter', 'to save'],
        ['Esc', 'to go back'],
      ]}
    >
      <Rows palette={props.palette} rows={rows} focus={focus} />
    </Dialog>
  )
}
