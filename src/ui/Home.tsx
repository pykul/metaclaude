// The first screen: what `mclaude` opens when no instance is named.
//
// It holds the two things Metaclaude is, and keeps them apart. On top are the
// instances, numbered, with the credential each will use: Enter or a number
// chooses one. Under them are two groups, each row with a letter. "Library"
// opens the library, and says how much is pinned, because pins change every
// session. "Instances" holds what is about no one instance: a new instance,
// finding the ones on this machine, choosing who shares. A number never means
// anything but an instance.
//
// What choosing an instance does depends on why the screen is up. As home,
// it opens the instance's page: a new session, a resume, incognito, its
// settings. When a command was typed and only the instance is missing, it
// starts that command there.

import { Box, Text, useInput, useWindowSize } from 'ink'
import { useEffect, useState } from 'react'
import type { Config, Instance } from '../instances/config.ts'
import { type Credential, describeCredential } from '../instances/credential.ts'
import { backgroundLine } from '../launch/background.ts'
import { PRODUCT, TAGLINE } from '../names.ts'
import { tildePath } from '../paths.ts'
import type { HomeContext } from '../screen.ts'
import { printable } from '../table.ts'
import { Dialog, type Hint } from './components.tsx'
import type { ScreenServices } from './InstancesApp.tsx'
import { LOGO_COLORS, logoRows } from './logo.ts'
import { MARK, type Palette } from './theme.ts'

/** The lines the mark takes at the top of a screen, with the empty one under it. */
export const BANNER_LINES = 4

/**
 * The mark and the name, with the versions beside them. Every screen but the
 * browser opens with it. In a window too short for the screen under it, it is
 * one line.
 */
export function Banner(props: {
  palette: Palette
  version: string
  claude: string | null
  compact?: boolean
}) {
  const { palette } = props
  const rows = logoRows()
  const claude = props.claude ? `Claude Code ${props.claude}` : 'Looking for Claude Code…'
  if (props.compact) {
    return (
      <Text wrap="truncate-end">
        {' '}
        <Text color={LOGO_COLORS[1]}>{rows[1]}</Text>
        {'   '}
        <Text bold>{PRODUCT}</Text>{' '}
        <Text color={palette.dim}>
          {props.version} · {claude}
        </Text>
      </Text>
    )
  }
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text>
        {' '}
        <Text color={LOGO_COLORS[0]}>{rows[0]}</Text>
        {'   '}
        <Text bold>{PRODUCT}</Text> <Text color={palette.dim}>{props.version}</Text>
      </Text>
      <Text>
        {' '}
        <Text color={LOGO_COLORS[1]}>{rows[1]}</Text>
        {'   '}
        <Text color={palette.dim}>{TAGLINE}</Text>
      </Text>
      <Text>
        {' '}
        <Text color={LOGO_COLORS[2]}>{rows[2]}</Text>
        {'   '}
        <Text color={palette.dim}>{claude}</Text>
      </Text>
    </Box>
  )
}

/** A row that a letter opens. */
interface Shortcut {
  letter: string
  label: string
  about: string
  open: () => void
}

/** How many lines a text takes in `room` columns. */
const linesOf = (text: string, room: number) => Math.max(1, Math.ceil(text.length / room))

export function Home(props: {
  services: ScreenServices
  config: Config
  /** Claude Code's version, once it is known. */
  claude: string | null
  /** The instance the cursor starts on. The default instance when left out. */
  focusName: string | undefined
  launchArgs: readonly string[]
  /**
   * Set when the screen is home: opened by `mclaude` alone, so choosing an
   * instance opens its page, and a session comes back here when it ends.
   * Left out when it only asks which instance a typed command should run in.
   */
  home?: HomeContext
  /** What was just done, such as an instance removed. Shown until the screen is left. */
  note?: string
  /** Called with the instance that was chosen. */
  onChoose: (instance: Instance) => void
  onAdd: () => void
  onDiscover: () => void
  onLibrary: () => void
  /** Opens the library to pin: Enter on an item pins it. */
  onPin: () => void
  onSharing: () => void
  onQuit: () => void
}) {
  const { services, config, home } = props
  const { palette } = services
  const instances = config.instances
  const [credentials, setCredentials] = useState<Record<string, Credential>>({})
  useEffect(() => {
    let live = true
    for (const instance of config.instances) {
      services.credential(instance).then((credential) => {
        if (live) setCredentials((known) => ({ ...known, [instance.name]: credential }))
      })
    }
    return () => {
      live = false
    }
  }, [services, config])

  // Claude Code folders on this machine that are not instances yet, such as one
  // made by hand since the last time. Looked for after the first draw.
  const [found, setFound] = useState<string[]>([])
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        setFound(
          services
            .discover(config.instances)
            .map((candidate) => tildePath(candidate.configDir, services.env)),
        )
      } catch {
        // Looking is a convenience. The screen works without it.
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [services, config])

  // How many items are pinned. Read after the first draw, as the credentials are.
  const [pinned, setPinned] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    services.pinned().then(
      (count) => {
        if (live) setPinned(count)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [services])

  const library: Shortcut[] = [
    {
      letter: 'l',
      label: 'Open the library',
      about: 'memory, skills and conversations of every instance',
      open: props.onLibrary,
    },
    {
      letter: 'p',
      label: 'Pin an item',
      about: 'choose what every session gets from now on',
      open: props.onPin,
    },
  ]
  const tools: Shortcut[] = [
    {
      letter: 'n',
      label: 'New instance',
      about: 'create one, or add one you already use by its folder',
      open: props.onAdd,
    },
    {
      letter: 'f',
      label: 'Find instances',
      about: 'add Claude Code folders already on this machine',
      open: props.onDiscover,
    },
    ...(instances.length > 1
      ? [
          {
            letter: 's',
            label: 'Sharing',
            about: 'choose which instances share with each other',
            open: props.onSharing,
          },
        ]
      : []),
  ]
  const shortcuts = [...library, ...tools]

  const wanted = props.focusName ?? home?.focus ?? config.defaultInstance
  const [focus, setFocus] = useState(() =>
    Math.max(
      0,
      instances.findIndex((instance) => instance.name === wanted),
    ),
  )
  const last = instances.length + shortcuts.length - 1
  const at = Math.min(focus, last)
  const choose = (index: number) => {
    const instance = instances[index]
    if (instance) props.onChoose(instance)
    else shortcuts[index - instances.length]?.open()
  }
  useInput((input, key) => {
    if (key.escape) return props.onQuit()
    if (key.upArrow || input === 'k') return setFocus(at === 0 ? last : at - 1)
    if (key.downArrow || input === 'j') return setFocus(at === last ? 0 : at + 1)
    if (key.return) return choose(at)
    // A number is always an instance, and a letter is always the row it marks.
    if (/^[1-9]$/.test(input)) {
      const instance = instances[Number(input) - 1]
      if (instance) props.onChoose(instance)
      return
    }
    shortcuts.find((shortcut) => shortcut.letter === input.toLowerCase())?.open()
  })

  const folders = instances.map((instance) => tildePath(instance.configDir, services.env))
  const logins = instances.map((instance) => {
    const credential = credentials[instance.name]
    return credential ? describeCredential(credential) : 'checking…'
  })
  const extras = instances.map((instance) =>
    [
      ...(instance.defaultFlags.length > 0 ? [instance.defaultFlags.join(' ')] : []),
      ...(instance.isolated ? ['isolated'] : []),
    ].join('  '),
  )
  const warnings = instances.map((instance) => {
    const found = services.warnings(instance)
    return found.length > 0 ? `${MARK.warning} ${found.join(' ')}` : ''
  })
  const nameWidth = Math.max(0, ...instances.map((instance) => instance.name.length))
  const loginWidth = Math.max(0, ...logins.map((login) => login.length))
  const folderWidth = Math.max(0, ...folders.map((folder) => folder.length))
  const labelWidth = Math.max(0, ...shortcuts.map((shortcut) => shortcut.label.length))
  // Where the credential column starts, and how wide a row is up to the end of its folder.
  const lead = 2 + 1 + 2 + nameWidth + 2 + 3
  const upToFolder = lead + loginWidth + 3 + folderWidth
  // The dialog keeps two columns on the left and one on the right.
  const window = useWindowSize()
  const room = Math.max(20, window.columns - 3)
  // Default flags are never cut short: a row too narrow for them gives them a line of their own.
  const beside = extras.map((more) => more.length > 0 && upToFolder + 3 + more.length <= room)

  const starting =
    props.launchArgs.length > 0 ? `claude ${props.launchArgs.join(' ')}` : 'Claude Code'
  const subtitle = printable(
    home
      ? `Enter opens it: new session, resume, incognito, settings. ${MARK.current} is the default.`
      : `Enter starts ${starting} with the instance's own login. ${MARK.current} marks the default.`,
  )
  // What the last choice came to, when a session has just come back here.
  const report = home?.problem
    ? { text: printable(home.problem), color: palette.error }
    : home?.background && home.background.length > 0
      ? {
          // Claude Code came back and the session did not end. Its own hint,
          // `claude attach`, only finds a session of the default folder.
          text: printable(backgroundLine(home.focus ?? '', home.background)),
          color: palette.success,
        }
      : home?.ended
        ? {
            // An incognito session may be gone by now, so there is no resume to promise.
            text:
              home.incognito === 'login'
                ? `The incognito session in "${printable(home.focus ?? '')}" has ended. Nothing of it was saved.`
                : home.incognito === 'separate'
                  ? `The incognito session in "${printable(home.focus ?? '')}" has ended.`
                  : `The session in "${printable(home.focus ?? '')}" has ended.`,
            color: palette.success,
          }
        : props.note
          ? { text: `${MARK.current} ${printable(props.note)}`, color: palette.success }
          : null
  // The line must fit in 80 columns. The rows show their own letters.
  const numbers = instances.length > 1 ? `1-${Math.min(9, instances.length)}` : '1'
  const hints: Hint[] = [
    ['↑↓', 'move'],
    [`Enter or ${numbers}`, home ? 'open an instance' : 'start it there'],
    ['a letter', 'opens its row'],
    ['Esc', 'quit'],
  ]

  // The screen is drawn in place, so it must be shorter than the window. When
  // it is not, the mark becomes one line, and then the groups close up.
  const notice = services.notice ? `${MARK.warning} ${services.notice}` : ''
  const more =
    found.length === 0
      ? ''
      : found.length === 1
        ? `Found on this machine: ${found[0]} · f adds it`
        : `Found on this machine: ${found.length} more Claude Code folders · f adds them`
  const instanceLines = instances.reduce(
    (sum, _instance, index) =>
      sum +
      1 +
      (extras[index] && !beside[index] ? linesOf(extras[index] ?? '', room - lead) : 0) +
      (warnings[index] ? linesOf(warnings[index] ?? '', room - 5) : 0),
    0,
  )
  const lines =
    4 + // the rule, the title, and the empty lines above and under the rows
    linesOf(subtitle, room) +
    (report ? linesOf(report.text, room) + 1 : 0) +
    instanceLines +
    (more ? 1 : 0) +
    shortcuts.length +
    4 + // the two headings, and the empty line above each
    (notice ? linesOf(notice, room) + 1 : 0) +
    1 // the hints
  const compact = BANNER_LINES + lines >= window.rows
  const dense = compact && 1 + lines >= window.rows
  // Dense, the two empty lines above the headings go.
  const gap = dense ? 0 : 1
  // The last thing to give way is the notice: it is cut to one line.
  const tight = dense && lines - 1 >= window.rows
  // With more instances than the window has lines for, a part of the list is
  // shown, around the pointer, and a line says how many are above and below.
  const others = 1 + lines - 2 - instanceLines - (tight && notice ? linesOf(notice, room) - 1 : 0)
  const fits = !dense || others + instanceLines < window.rows
  const capacity = fits
    ? instances.length
    : Math.max(3, Math.min(instances.length, window.rows - 1 - others - 2))
  const pointed = Math.min(at, instances.length - 1)
  const firstShown = fits
    ? 0
    : Math.max(0, Math.min(pointed - Math.floor(capacity / 2), instances.length - capacity))
  const hiddenBelow = instances.length - firstShown - capacity

  const pointer = (focused: boolean) => (
    <Text color={palette.focus}>{focused ? MARK.pointer : ' '} </Text>
  )
  const shortcutRow = (shortcut: Shortcut, index: number) => {
    const focused = instances.length + index === at
    return (
      <Text key={shortcut.letter} wrap="truncate-end">
        {pointer(focused)}
        <Text color={palette.accent} bold>
          {shortcut.letter}
        </Text>
        {'  '}
        <Text {...(focused ? { color: palette.focus, bold: true } : {})}>
          {shortcut.label.padEnd(labelWidth)}
        </Text>
        <Text color={palette.dim}>
          {'   '}
          {shortcut.about}
        </Text>
      </Text>
    )
  }
  return (
    <Box flexDirection="column" flexGrow={1}>
      <Banner
        palette={palette}
        version={services.version}
        claude={props.claude}
        compact={compact}
      />
      <Dialog palette={palette} title="Choose an instance" subtitle={subtitle} hints={hints}>
        {report ? (
          <Box marginBottom={1}>
            <Text color={report.color} wrap="wrap">
              {report.text}
            </Text>
          </Box>
        ) : null}
        {firstShown > 0 ? (
          <Text color={palette.dim}>
            {'  '}
            {MARK.more.up} {firstShown} more
          </Text>
        ) : null}
        {instances.slice(firstShown, firstShown + capacity).map((instance, offset) => {
          const index = firstShown + offset
          const focused = index === at
          const isDefault = instance.name === config.defaultInstance
          const more = extras[index] ?? ''
          return (
            <Box key={instance.name} flexDirection="column">
              <Text wrap="truncate-end">
                {pointer(focused)}
                <Text color={palette.dim}>{index + 1}</Text>
                {'  '}
                <Text bold {...(focused ? { color: palette.focus } : {})}>
                  {instance.name}
                </Text>
                <Text color={palette.success}>{isDefault ? ` ${MARK.current}` : '  '}</Text>
                {' '.repeat(nameWidth - instance.name.length)}
                {'   '}
                {printable((logins[index] ?? '').padEnd(loginWidth))}
                <Text color={palette.dim}>
                  {'   '}
                  {printable((folders[index] ?? '').padEnd(folderWidth))}
                  {beside[index] ? `   ${printable(more)}` : ''}
                </Text>
              </Text>
              {more.length > 0 && !beside[index] ? (
                <Box paddingLeft={lead}>
                  <Text color={palette.dim} wrap="wrap">
                    {printable(more)}
                  </Text>
                </Box>
              ) : null}
              {warnings[index] ? (
                <Box paddingLeft={5}>
                  <Text color={palette.warning} wrap="wrap">
                    {warnings[index]}
                  </Text>
                </Box>
              ) : null}
            </Box>
          )
        })}
        {hiddenBelow > 0 ? (
          <Text color={palette.dim}>
            {'  '}
            {MARK.more.down} {hiddenBelow} more
          </Text>
        ) : null}
        {more ? (
          <Box paddingLeft={2}>
            <Text wrap="truncate-end">
              <Text color={palette.accent} bold>
                +
              </Text>
              <Text color={palette.dim}>
                {'  '}
                {printable(more)}
              </Text>
            </Text>
          </Box>
        ) : null}
        <Box marginTop={gap}>
          <Text wrap="truncate-end">
            <Text bold>Library</Text>
            <Text color={palette.dim}>
              {pinned === null
                ? ''
                : pinned === 0
                  ? '   nothing pinned'
                  : `   ${pinned} pinned for every session`}
            </Text>
          </Text>
        </Box>
        {library.map((shortcut, index) => shortcutRow(shortcut, index))}
        <Box marginTop={gap}>
          <Text bold>Instances</Text>
        </Box>
        {tools.map((shortcut, index) => shortcutRow(shortcut, library.length + index))}
        {notice ? (
          <Box marginTop={1}>
            <Text color={palette.warning} wrap={tight ? 'truncate-end' : 'wrap'}>
              {notice}
            </Text>
          </Box>
        ) : null}
      </Dialog>
    </Box>
  )
}
