// One instance: what can be done in it. A new session, a session to go back
// to, or an incognito one. Under those, with a letter, what can be done with
// the instance itself: its name, its default flags, whether Metaclaude keeps it.
//
// The first screen leads here, so that choosing where comes before choosing what.

import { Box, Text, useInput } from 'ink'
import { useEffect, useState } from 'react'
import type { Config, Instance } from '../instances/config.ts'
import { type Credential, describeCredential } from '../instances/credential.ts'
import { joinFlags } from '../instances/rename.ts'
import { tildePath } from '../paths.ts'
import { printable } from '../table.ts'
import { Dialog } from './components.tsx'
import type { ScreenServices } from './InstancesApp.tsx'
import { MARK } from './theme.ts'

interface Choice {
  label: string
  about: string
  open: () => void
}

export function InstanceView(props: {
  services: ScreenServices
  config: Config
  instance: Instance
  /** What was just done to the instance, such as a rename. Shown until the next key. */
  note?: string
  onNew: () => void
  onResume: () => void
  onIncognito: () => void
  onManage: () => void
  onBack: () => void
}) {
  const { services, config, instance } = props
  const { palette } = services
  const [credential, setCredential] = useState<Credential | null>(null)
  useEffect(() => {
    let live = true
    setCredential(null)
    services.credential(instance).then((found) => {
      if (live) setCredential(found)
    })
    return () => {
      live = false
    }
  }, [services, instance])

  const sessions: Choice[] = [
    { label: 'New session', about: 'start Claude Code in this instance', open: props.onNew },
    {
      label: 'Resume a session',
      about: 'pick up a conversation where it stopped',
      open: props.onResume,
    },
    {
      label: 'Incognito session',
      about: 'starts empty; nothing is saved unless you say so',
      open: props.onIncognito,
    },
  ]
  const manage: Choice = {
    label: 'Manage',
    about: 'rename, make default, default flags, remove',
    open: props.onManage,
  }
  const [focus, setFocus] = useState(0)
  const [note, setNote] = useState(props.note ?? '')
  const last = sessions.length
  useInput((input, key) => {
    setNote('')
    if (key.escape) return props.onBack()
    if (key.upArrow || input === 'k') return setFocus(focus === 0 ? last : focus - 1)
    if (key.downArrow || input === 'j') return setFocus(focus === last ? 0 : focus + 1)
    if (key.return) return (sessions[focus] ?? manage).open()
    // A number is a kind of session, and the letter is the instance itself.
    if (/^[1-9]$/.test(input)) return sessions[Number(input) - 1]?.open()
    if (input.toLowerCase() === 'm') return manage.open()
  })

  const flags = joinFlags(instance.defaultFlags)
  const warnings = services.warnings(instance)
  const about = [
    [
      tildePath(instance.configDir, services.env),
      credential ? describeCredential(credential) : 'checking…',
      ...(instance.name === config.defaultInstance ? ['the default instance'] : []),
      ...(instance.isolated ? ['isolated'] : []),
    ].join(' · '),
    ...(instance.defaultFlags.length > 0
      ? [`Every session here starts with: ${flags ?? instance.defaultFlags.join(' ')}`]
      : []),
  ].map((line) => printable(line))
  const width = Math.max(manage.label.length, ...sessions.map((choice) => choice.label.length))

  const row = (choice: Choice, mark: string, focused: boolean, letter: boolean) => (
    <Text key={choice.label} wrap="truncate-end">
      <Text color={palette.focus}>{focused ? MARK.pointer : ' '}</Text>{' '}
      <Text {...(letter ? { color: palette.accent, bold: true } : { color: palette.dim })}>
        {mark.padEnd(4)}
      </Text>
      <Text {...(focused ? { color: palette.focus, bold: true } : {})}>
        {choice.label.padEnd(width)}
      </Text>
      <Text color={palette.dim}>
        {'   '}
        {choice.about}
      </Text>
    </Text>
  )
  return (
    <Dialog
      palette={palette}
      title={`Instance "${printable(instance.name)}"`}
      subtitle={about}
      hints={[
        ['↑/↓', 'to navigate'],
        ['Enter', 'to choose'],
        ['Esc', 'to go back'],
      ]}
    >
      {note ? (
        <Box marginBottom={1}>
          <Text color={palette.success} wrap="wrap">
            {MARK.current} {printable(note)}
          </Text>
        </Box>
      ) : null}
      {warnings.length > 0 ? (
        <Box marginBottom={1}>
          <Text color={palette.warning} wrap="wrap">
            {MARK.warning} {warnings.join(' ')}
          </Text>
        </Box>
      ) : null}
      {sessions.map((choice, index) => row(choice, `${index + 1}.`, index === focus, false))}
      <Box marginTop={1}>{row(manage, 'm', focus === last, true)}</Box>
    </Dialog>
  )
}
