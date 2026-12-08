// An incognito session of an instance: of which kind. The session that
// follows looks like any other, so this screen says in plain words what each
// kind does, and above all what happens to the conversation when the session
// is left.

import { Box, Text, useInput } from 'ink'
import { useEffect, useState } from 'react'
import type { Instance } from '../instances/config.ts'
import { type Credential, describeCredential } from '../instances/credential.ts'
import type { IncognitoKind } from '../launch/args.ts'
import { Dialog } from './components.tsx'
import type { ScreenServices } from './InstancesApp.tsx'
import { MARK } from './theme.ts'

/** The login a kind would use, in a few words. */
function loginOf(kind: IncognitoKind, credential: Credential | undefined): string {
  if (!credential) return 'checking…'
  const missing =
    credential.state === 'new' || (credential.state === 'known' && !credential.loggedIn)
  if (!missing) return describeCredential(credential)
  return kind === 'login' ? 'not logged in' : 'asks you to sign in the first time'
}

interface Kind {
  kind: IncognitoKind
  title: string
  /** Whose login it uses. The state of that login is shown after it. */
  login: string
  about: string
}

const KINDS: readonly Kind[] = [
  {
    kind: 'login',
    title: 'Nothing is saved',
    login: "the instance's own",
    about:
      'The conversation is never written to disk. When you leave the session with /exit, it is gone and cannot be resumed. ' +
      'Everything of yours is off for this session: memory, CLAUDE.md files, skills, plugins, hooks, MCP servers and /mclaude. ' +
      "It runs in Claude Code's safe mode.",
  },
  {
    kind: 'separate',
    title: 'You decide at the end',
    login: 'its own, in a separate and empty folder',
    about:
      'When you leave the session with /exit, Metaclaude asks you: save the conversation to the instance, where you can resume it, or delete it. ' +
      "The project's own CLAUDE.md still applies, and /mclaude works.",
  },
]

export function IncognitoView(props: {
  services: ScreenServices
  instance: Instance
  onStart: (kind: IncognitoKind) => void
  onBack: () => void
}) {
  const { services, instance } = props
  const { palette } = services

  // The two logins of the instance: its own, and its incognito folder's.
  const [logins, setLogins] = useState<Partial<Record<IncognitoKind, Credential>>>({})
  useEffect(() => {
    let live = true
    setLogins({})
    services.credential(instance).then((credential) => {
      if (live) setLogins((known) => ({ ...known, login: credential }))
    })
    services.incognitoCredential(instance).then((credential) => {
      if (live) setLogins((known) => ({ ...known, separate: credential }))
    })
    return () => {
      live = false
    }
  }, [services, instance])

  const [focus, setFocus] = useState(0)
  useInput((input, key) => {
    if (key.escape) return props.onBack()
    if (key.upArrow || key.downArrow || input === 'k' || input === 'j') {
      return setFocus(focus === 0 ? 1 : 0)
    }
    const start = (index: number) => {
      const picked = KINDS[index]
      if (picked) props.onStart(picked.kind)
    }
    if (key.return) return start(focus)
    if (input === '1' || input === '2') return start(Number(input) - 1)
  })

  return (
    <Dialog
      palette={palette}
      title={`Incognito session in "${instance.name}"`}
      subtitle={[
        'It starts empty: nothing pinned, no memory. What becomes of the conversation?',
        'It ends when you leave it: it cannot be sent to the background.',
      ]}
      hints={[
        ['↑/↓', 'to navigate'],
        ['Enter', 'to start'],
        ['Esc', 'to go back'],
      ]}
    >
      {KINDS.map((option, index) => {
        const focused = index === focus
        return (
          <Box key={option.kind} flexDirection="column" marginTop={index === 0 ? 0 : 1}>
            <Text wrap="truncate-end">
              <Text color={palette.focus}>{focused ? MARK.pointer : ' '}</Text>{' '}
              <Text color={palette.dim}>{`${index + 1}.`.padEnd(4)}</Text>
              <Text bold {...(focused ? { color: palette.focus } : {})}>
                {option.title}
              </Text>
            </Text>
            <Box paddingLeft={6} flexDirection="column">
              <Text wrap="truncate-end">
                <Text color={palette.dim}>Login: {option.login} </Text>(
                {loginOf(option.kind, logins[option.kind])})
              </Text>
              <Text color={palette.dim} wrap="wrap">
                {option.about}
              </Text>
            </Box>
          </Box>
        )
      })}
    </Dialog>
  )
}
