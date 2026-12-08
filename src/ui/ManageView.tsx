// Manage one instance: rename it, make it the default, change its default
// flags, or remove it from Metaclaude. The instance's page leads here.
//
// Nothing here touches an instance's own folder. A rename changes what
// Metaclaude calls it. A removal makes Metaclaude forget it.

import { Box, Text } from 'ink'
import { useState } from 'react'
import { UserError } from '../errors.ts'
import type { Config, Instance } from '../instances/config.ts'
import { joinFlags, splitFlags } from '../instances/rename.ts'
import { COMMAND } from '../names.ts'
import { tildePath } from '../paths.ts'
import { printable } from '../table.ts'
import { Dialog, type Row, Rows, TextField, useRowFocus } from './components.tsx'
import type { ScreenServices } from './InstancesApp.tsx'
import { MARK } from './theme.ts'

type Step = 'actions' | 'rename' | 'flags' | 'remove'

export function ManageView(props: {
  services: ScreenServices
  config: Config
  instance: Instance
  /** Called with the config after a change that leaves the instance where it was. */
  onChanged: (config: Config) => void
  /** Called after a rename, with the new name and a line that says what happened. */
  onRenamed: (config: Config, name: string, said: string) => void
  /** Called after the instance was removed, with a line that says so. */
  onRemoved: (config: Config, said: string) => void
  onBack: () => void
}) {
  const { services, config, instance } = props
  const { palette } = services
  const [step, setStep] = useState<Step>('actions')
  const [text, setText] = useState('')
  const [problem, setProblem] = useState('')
  /** What the last change did, shown until the next key. */
  const [done, setDone] = useState('')

  /** Runs a change and hands on the new config, or says why it could not be made. */
  const attempt = (run: () => Config, then: (config: Config) => void) => {
    try {
      const after = run()
      setProblem('')
      setStep('actions')
      then(after)
    } catch (error) {
      setProblem(error instanceof UserError ? error.message : String(error))
    }
  }

  const isDefault = instance.name === config.defaultInstance
  const flags = joinFlags(instance.defaultFlags)
  const actions: (Row & { run: () => void })[] = [
    {
      key: 'rename',
      label: 'Rename it',
      description: 'its folder stays where it is',
      run: () => {
        setText(instance.name)
        setStep('rename')
      },
    },
    ...(isDefault
      ? []
      : [
          {
            key: 'default',
            label: 'Make it the default',
            description: `now: ${config.defaultInstance ?? 'none'}`,
            run: () =>
              attempt(
                () => services.setDefaultInstance(instance.name),
                (after) => {
                  props.onChanged(after)
                  setDone(`"${instance.name}" is the default instance now.`)
                },
              ),
          },
        ]),
    {
      key: 'flags',
      label: 'Change its default flags',
      description: instance.defaultFlags.length > 0 ? `now: ${flags ?? 'set'}` : 'now: none',
      run: () => {
        if (flags === null) {
          setProblem(
            `These flags hold both kinds of quote, which one line cannot carry. Change them with: ${COMMAND} instances set ${instance.name} -- <flags>`,
          )
          return
        }
        setText(flags)
        setStep('flags')
      },
    },
    {
      key: 'remove',
      label: 'Remove it from Metaclaude',
      description: 'its folder stays, with everything in it',
      run: () => setStep('remove'),
    },
  ]
  const [actionFocus] = useRowFocus({
    count: actions.length,
    active: step === 'actions',
    onCancel: props.onBack,
    onChoose: (index) => {
      setProblem('')
      setDone('')
      actions[index]?.run()
    },
  })

  const confirm: Row[] = [
    { key: 'keep', label: 'Keep it' },
    { key: 'remove', label: `Remove "${instance.name}" from Metaclaude` },
  ]
  const [confirmFocus] = useRowFocus({
    count: confirm.length,
    active: step === 'remove',
    onCancel: () => setStep('actions'),
    onChoose: (index) => {
      if (index === 0) return setStep('actions')
      attempt(
        () => services.removeInstance(instance.name),
        (after) =>
          props.onRemoved(
            after,
            `Removed "${instance.name}" from Metaclaude. Its folder is untouched.`,
          ),
      )
    },
  })

  const status = problem ? (
    <Box marginTop={1}>
      <Text color={palette.error} wrap="wrap">
        {printable(problem)}
      </Text>
    </Box>
  ) : done ? (
    <Box marginTop={1}>
      <Text color={palette.success} wrap="wrap">
        {MARK.current} {printable(done)}
      </Text>
    </Box>
  ) : null

  if (step === 'rename') {
    return (
      <Dialog
        palette={palette}
        title={`Rename instance "${instance.name}"`}
        subtitle="Only the name changes. Its folder, its login and its sessions stay as they are, and its pins, summaries and archived conversations follow the new name."
        hints={[
          ['Enter', 'to rename'],
          ['Esc', 'to go back'],
        ]}
      >
        <TextField
          key="rename"
          palette={palette}
          label="New name"
          value={text}
          onChange={(value) => {
            setText(value)
            setProblem('')
          }}
          onCancel={() => {
            setProblem('')
            setStep('actions')
          }}
          onSubmit={(value) => {
            const to = value.trim()
            if (!to) return setProblem('Type a name, such as work.')
            if (to === instance.name) return setStep('actions')
            attempt(
              () => services.renameInstance(instance.name, to),
              (after) =>
                props.onRenamed(
                  after,
                  to,
                  `"${instance.name}" is "${to}" now. Start it with: ${COMMAND} ${to}`,
                ),
            )
          }}
          note={`You will start it with: ${COMMAND} ${text.trim() || '<name>'}`}
          {...(problem ? { error: printable(problem) } : {})}
        />
      </Dialog>
    )
  }

  if (step === 'flags') {
    return (
      <Dialog
        palette={palette}
        title={`Default flags of "${instance.name}"`}
        subtitle="Flags added to every start of this instance, such as --dangerously-skip-permissions or --model opus. Leave it empty to have none."
        hints={[
          ['Enter', 'to save'],
          ['Esc', 'to go back'],
        ]}
      >
        <TextField
          key="flags"
          palette={palette}
          label="Flags"
          value={text}
          onChange={(value) => {
            setText(value)
            setProblem('')
          }}
          onCancel={() => {
            setProblem('')
            setStep('actions')
          }}
          onSubmit={(value) =>
            attempt(
              () => services.setDefaultFlags(instance.name, splitFlags(value)),
              (after) => {
                props.onChanged(after)
                setDone(
                  value.trim()
                    ? `"${instance.name}" now starts with: ${value.trim()}`
                    : `"${instance.name}" has no default flags now.`,
                )
              },
            )
          }
          note={`For one start without them: ${COMMAND} ${instance.name} --no-default-flags`}
          {...(problem ? { error: printable(problem) } : {})}
        />
      </Dialog>
    )
  }

  if (step === 'remove') {
    return (
      <Dialog
        palette={palette}
        title={`Remove "${instance.name}" from Metaclaude?`}
        subtitle={[
          `Metaclaude forgets the instance. Its folder ${tildePath(instance.configDir, services.env)} is not touched: the login, the memory and every conversation stay, and plain Claude Code keeps working there.`,
          'What is pinned from it is no longer handed to sessions. You can add the folder again at any time.',
        ]}
        hints={[
          ['↑/↓', 'to navigate'],
          ['Enter', 'to confirm'],
          ['Esc', 'to keep it'],
        ]}
      >
        <Rows palette={palette} rows={confirm} focus={confirmFocus} />
        {status}
      </Dialog>
    )
  }

  const variables = [
    ...Object.keys(instance.env),
    ...instance.passEnv.map((variable) => `${variable} (from your shell)`),
  ]
  return (
    <Dialog
      palette={palette}
      title={`Manage instance "${instance.name}"`}
      subtitle={[
        tildePath(instance.configDir, services.env),
        ...(variables.length > 0
          ? [
              `Variables: ${variables.join(', ')}. Change them with: ${COMMAND} instances set ${instance.name}`,
            ]
          : []),
      ].map((line) => printable(line))}
      hints={[
        ['↑/↓', 'to navigate'],
        ['Enter', 'to choose'],
        ['Esc', 'to go back'],
      ]}
    >
      <Rows palette={palette} rows={actions} focus={actionFocus} />
      {status}
    </Dialog>
  )
}
