import { describe, expect, test } from 'bun:test'
import { render } from 'ink-testing-library'
import type { Item } from '../plugin/hooks/browser/core.ts'
import { UserError } from '../src/errors.ts'
import {
  addInstance,
  type Config,
  changeInstance,
  emptyConfig,
  type Instance,
  type InstanceDraft,
  removeInstance,
  setDefaultInstance,
} from '../src/instances/config.ts'
import type { Candidate } from '../src/instances/discover.ts'
import { renameInstance } from '../src/instances/rename.ts'
import { startableOf } from '../src/launch/start.ts'
import type { HomeContext } from '../src/screen.ts'
import type { RecentSession } from '../src/sessions/recent.ts'
import { InstancesApp, type ScreenResult, type ScreenServices } from '../src/ui/InstancesApp.tsx'
import { pickPalette } from '../src/ui/theme.ts'
import { ruledOut } from './helpers/words.ts'

const KEY = {
  up: '\u001B[A',
  down: '\u001B[B',
  right: '\u001B[C',
  left: '\u001B[D',
  home: '\u001B[H',
  end: '\u001B[F',
  enter: '\r',
  escape: '\u001B',
  space: ' ',
}
const HOME = '/home/user'
/** Every frame these tests looked at. The last test reads them all for words that are ruled out. */
const FRAMES = new Set<string>()
const NO_HOME = '/nonexistent-mclaude-home'
const NOW = new Date('2026-12-06T12:00:00Z')

function instance(name: string, extra: Partial<Instance> = {}): Instance {
  return {
    name,
    configDir: `${HOME}/.claude-${name}`,
    env: {},
    passEnv: [],
    defaultFlags: [],
    ...extra,
  }
}

/** A screen over an in-memory config, with keys typed one at a time. */
function open(
  start: Instance[],
  options: {
    candidates?: Candidate[]
    args?: string[]
    notice?: string
    assets?: Item[]
    /** Set to open the screen as home, as `mclaude` alone does. */
    home?: HomeContext
    sessions?: RecentSession[]
    /** How many items are pinned for every session. */
    pinned?: number
  } = {},
) {
  let config: Config = {
    ...emptyConfig(),
    instances: start,
    defaultInstance: start[0]?.name ?? null,
  }
  const results: ScreenResult[] = []
  const added: InstanceDraft[] = []
  const actions: string[] = []
  let assets: Item[] = options.assets ?? []
  const services: ScreenServices = {
    env: { HOME },
    version: '0.1.0',
    palette: pickPalette({}),
    loadConfig: () => config,
    addInstance: (draft) => {
      config = addInstance(config, draft, NO_HOME)
      added.push(draft)
      return config
    },
    credential: async (item) =>
      item.name === 'work'
        ? { state: 'known', loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }
        : { state: 'new' },
    claudeVersion: async () => '2.1.337',
    discover: (known) =>
      (options.candidates ?? []).filter((c) => !known.some((k) => k.configDir === c.configDir)),
    suggest: (typed) =>
      typed.includes('/')
        ? { name: typed.split('-').pop() as string, folder: typed.replace('~', HOME) }
        : { name: typed, folder: `${HOME}/.claude-${typed}` },
    resolveFolder: (typed) => typed.replace('~', HOME),
    folderExists: (folder) => folder.endsWith('existing'),
    // A small stand-in for what the browser reads: every asset sits right under its kind.
    browser: {
      tree: async () => ({
        instances: config.instances.map((item) => ({
          instance: item.name,
          kinds: ['memory', 'skill', 'transcript', 'summary'].map((kind) => ({
            kind,
            count: assets.filter((asset) => asset.instance === item.name && asset.kind === kind)
              .length,
          })),
        })),
        pinned: assets.filter((asset) => asset.pinned),
      }),
      children: async (request) => {
        const items = assets.filter(
          (asset) => asset.instance === request.instance && asset.kind === request.kind,
        )
        return { folders: [], items, total: items.length }
      },
      read: async (id, from, find) => {
        const lines = [
          // A heading, as the real text of a conversation or a file opens with one.
          `# ${assets.find((asset) => asset.id === id)?.label ?? 'A file'}`,
          '',
          'The importer skips empty files now.',
          'Nothing else was decided.',
        ]
        return {
          id,
          title: assets.find((asset) => asset.id === id)?.label ?? id,
          meta: 'work',
          from,
          lines,
          total: lines.length,
          find,
          matches: find
            ? lines.flatMap((line, index) =>
                line.toLowerCase().includes(find.toLowerCase()) ? [index] : [],
              )
            : [],
        }
      },
      search: async (query, part, name) => {
        const found = assets.filter(
          (asset) =>
            (name === undefined || asset.instance === name) &&
            (asset.kind === 'transcript') === (part === 'conversations') &&
            asset.label.toLowerCase().includes(query.toLowerCase()),
        )
        return {
          groups: found.length
            ? [{ instance: 'work', kind: found[0]?.kind ?? '', items: found, more: false }]
            : [],
          note: '',
        }
      },
      act: async (action, id, useFor) => {
        actions.push(`${action} ${id} ${useFor}`.trim())
        if (action === 'pin' || action === 'unpin') {
          assets = assets.map((asset) =>
            asset.id === id ? { ...asset, pinned: action === 'pin', useFor } : asset,
          )
        }
        // As the launcher says it: with the item as people write it.
        return `Did ${action} ${id.replace('/transcript/', '/conversation/')}.`
      },
    },
    renameInstance: (from, to) => {
      // No folder of Metaclaude's own in these tests: only the config changes.
      config = renameInstance(config, NO_HOME, from, to, () => false)
      actions.push(`rename ${from} ${to}`)
      return config
    },
    setDefaultInstance: (name) => {
      config = setDefaultInstance(config, name)
      actions.push(`default ${name}`)
      return config
    },
    setDefaultFlags: (name, flags) => {
      config = changeInstance(config, name, { defaultFlags: flags }, NO_HOME)
      actions.push(`flags ${name} ${JSON.stringify(flags)}`)
      return config
    },
    removeInstance: (name) => {
      config = removeInstance(config, name)
      actions.push(`remove ${name}`)
      return config
    },
    setSharing: (isolated) => {
      actions.push(`isolated ${[...isolated].join(',')}`)
      config = {
        ...config,
        instances: config.instances.map((item) => ({ ...item, isolated: isolated.has(item.name) })),
      }
      return config
    },
    warnings: (item) => (item.name === 'guarded' ? ['It is inside a folder macOS protects.'] : []),
    notice: options.notice ?? null,
    now: () => NOW,
    pinned: async () => options.pinned ?? 0,
    sessions: async (from, count, name) => {
      const all = (options.sessions ?? []).filter((session) => session.instance === name)
      return {
        rows: all.slice(from, from + count),
        next: from + count < all.length ? from + count : null,
      }
    },
    incognitoCredential: async (item) =>
      item.name === 'bedrock'
        ? { state: 'known', loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' }
        : { state: 'new' },
    resumable: (id) => {
      const [name = '', kind, sessionId = ''] = id.split('/')
      if (kind !== 'transcript') throw new UserError(`${id} is not a conversation.`)
      if (sessionId.startsWith('dead')) throw new UserError('It is only in the archive now.')
      return { instance: name, sessionId }
    },
    // The real rule for which instances are offered, over what these tests made up.
    startable: async (id) => {
      const [name = '', kind = '', sessionId = ''] = id.split('/')
      const session = (options.sessions ?? []).find((item) => item.sessionId === sessionId)
      const item = assets.find((asset) => asset.id === id)
      return startableOf(
        config,
        {
          ref: { instance: name, kind: kind as 'transcript', name: sessionId },
          label: session?.label ?? item?.label ?? '',
          path: '',
          size: 0,
          modified: 0,
        },
        // A session of these tests names its folder with `~`. A conversation of the library ran in one made up here.
        { ran: session ? session.folder.replace('~', HOME) : `${HOME}/work/importer` },
        (folder) => !folder.includes('/gone/'),
        `${HOME}/here`,
      )
    },
  }
  const screen = render(
    <InstancesApp
      services={services}
      launchArgs={options.args ?? []}
      {...(options.home ? { home: options.home } : {})}
      onDone={(result) => results.push(result)}
    />,
  )
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      screen.stdin.write(key)
      await Bun.sleep(15)
    }
  }
  const frame = () => {
    const drawn = screen.lastFrame() ?? ''
    FRAMES.add(drawn)
    return drawn
  }
  return { ...screen, press, results, added, actions, frame }
}

const candidate = (name: string, extra: Partial<Candidate> = {}): Candidate => ({
  name,
  configDir: `${HOME}/.claude-${name}`,
  source: 'a folder in your home',
  env: {},
  passEnv: [],
  defaultFlags: [],
  inlineSecrets: [],
  ...extra,
})

describe('the list', () => {
  test('shows each instance with its folder and credential, and the default marked', async () => {
    const screen = open([
      instance('work', { defaultFlags: ['--dangerously-skip-permissions'] }),
      instance('scratch'),
    ])
    await Bun.sleep(30)
    const frame = screen.frame()
    // The mark, the name and the two versions.
    expect(frame).toContain('█▙ ▟█   Metaclaude 0.1.0')
    expect(frame).toContain('█ ▀ █   Claude Code 2.1.337')
    expect(frame).toContain('Choose an instance')
    // The instances are numbered, and line up in columns.
    expect(frame).toContain(
      '❯ 1  work ✔      claude.ai login                        ~/.claude-work',
    )
    expect(frame).toContain(
      '  2  scratch     new folder, signs in on first launch   ~/.claude-scratch',
    )
    // The row has no room for the default flags here, so they get a line of their own, whole.
    expect(frame).toContain('\n                   --dangerously-skip-permissions\n')
    expect(frame).toContain(
      '↑↓ move · Enter or 1-2 start it there · a letter opens its row · Esc quit',
    )
  })

  test('under the instances are the two things Metaclaude is: the library, and the instances as a set', async () => {
    const screen = open([instance('work'), instance('scratch')], { pinned: 3 })
    await Bun.sleep(40)
    const lines = screen
      .frame()
      .split('\n')
      .map((line) => line.trim())
    const library = lines.findIndex((line) => line.startsWith('Library'))
    expect(library).toBeGreaterThan(lines.findIndex((line) => line.includes('2  scratch')))
    expect(lines[library - 1]).toBe('')
    // Pins change every session, so their number is here, without opening anything.
    expect(lines[library]).toBe('Library   3 pinned for every session')
    expect(lines[library + 1]).toBe(
      'l  Open the library   memory, skills and conversations of every instance',
    )
    // Pinning is what the library is for most often, so it has a row of its own.
    expect(lines[library + 2]).toBe(
      'p  Pin an item        choose what every session gets from now on',
    )
    expect(lines[library + 3]).toBe('')
    expect(lines[library + 4]).toBe('Instances')
    expect(lines.slice(library + 5, library + 8)).toEqual([
      'n  New instance       create one, or add one you already use by its folder',
      'f  Find instances     add Claude Code folders already on this machine',
      's  Sharing            choose which instances share with each other',
    ])
    // No row here has a number, and a number that is no instance does nothing.
    expect(screen.frame()).not.toMatch(/[3-9]\s+(Open|New|Find|Sharing)/)
    await screen.press('3', '4', '9')
    expect(screen.results).toEqual([])
    expect(screen.frame()).toContain('Choose an instance')
  })

  test('the heading of the library says when nothing is pinned, and counts one as one', async () => {
    const none = open([instance('work')])
    await Bun.sleep(40)
    expect(none.frame()).toContain('Library   nothing pinned')
    const one = open([instance('work')], { pinned: 1 })
    await Bun.sleep(40)
    expect(one.frame()).toContain('Library   1 pinned for every session')
  })

  test('l opens the library, and a letter that opens no row does nothing', async () => {
    const screen = open([instance('work')], { assets: [] })
    await screen.press('b')
    expect(screen.frame()).toContain('Choose an instance')
    await screen.press('l')
    await Bun.sleep(60)
    expect(screen.frame()).toContain('Metaclaude library')
    expect(screen.frame()).not.toContain('Choose an instance')
  })

  test('with one instance there is nobody to share with, so Sharing is not offered', async () => {
    const screen = open([instance('work')])
    expect(screen.frame()).not.toContain('Sharing')
    expect(screen.frame()).toContain('Enter or 1 start it there · a letter opens its row')
    await screen.press('s')
    expect(screen.frame()).toContain('Choose an instance')
  })

  test('a letter opens its tool from anywhere, in either case', async () => {
    const lower = open([instance('work'), instance('scratch')])
    await lower.press('f')
    expect(lower.frame()).toContain('Find instances')
    const upper = open([instance('work'), instance('scratch')])
    await upper.press(KEY.down, 'S')
    expect(upper.frame()).toContain('Which instances share?')
  })

  test('Enter starts the focused instance, and the arrows move the focus', async () => {
    const first = open([instance('work'), instance('scratch')])
    await first.press(KEY.enter)
    expect(first.results).toEqual([{ kind: 'launch', instance: 'work' }])

    const second = open([instance('work'), instance('scratch')])
    await second.press(KEY.down)
    expect(second.frame()).toContain('❯ 2  scratch')
    // The arrows go through the instances and on into the tools, and around.
    await second.press(KEY.down)
    expect(second.frame()).toContain('❯ l  Open the library')
    await second.press(KEY.up, KEY.up, KEY.up)
    expect(second.frame()).toContain('❯ s  Sharing')
    await second.press(KEY.down, KEY.down, KEY.enter)
    expect(second.results).toEqual([{ kind: 'launch', instance: 'scratch' }])
  })

  test('Enter on a tool opens it', async () => {
    const screen = open([instance('work'), instance('scratch')])
    // Two instances, the library, pinning, and then the first of the instances' tools.
    await screen.press(KEY.down, KEY.down, KEY.down, KEY.down, KEY.enter)
    expect(screen.frame()).toContain('Name or folder')
    expect(screen.results).toEqual([])
  })

  test('a number starts that instance, and Esc quits', async () => {
    const byNumber = open([instance('work'), instance('scratch')])
    await byNumber.press('2')
    expect(byNumber.results).toEqual([{ kind: 'launch', instance: 'scratch' }])

    const quit = open([instance('work')])
    await quit.press(KEY.escape)
    await Bun.sleep(150)
    expect(quit.results).toEqual([{ kind: 'quit' }])
  })

  test('default flags and "isolated" sit beside the folder when the row has room', async () => {
    const screen = open([instance('work', { defaultFlags: ['--model', 'opus'], isolated: true })])
    await Bun.sleep(30)
    expect(screen.frame()).toContain(
      '❯ 1  work ✔   claude.ai login   ~/.claude-work   --model opus  isolated',
    )
  })

  test('says what a launch will pass on', async () => {
    const screen = open([instance('work'), instance('scratch')], { args: ['--model', 'opus'] })
    expect(screen.frame()).toContain(
      "Enter starts claude --model opus with the instance's own login.",
    )
  })
})

describe('a new instance', () => {
  test('a name creates one in a new folder, which can be changed before it is added', async () => {
    const screen = open([instance('work')])
    await screen.press('n')
    expect(screen.frame()).toContain('New instance')
    expect(screen.frame()).toContain(
      'Type a name to create an instance with its own login, memory and history.',
    )
    await screen.press(...'team')
    expect(screen.frame()).toContain('Name or folder  ❯ team')
    expect(screen.frame()).toContain('A new instance "team", in the new folder ~/.claude-team')
    await screen.press(KEY.enter)
    expect(screen.frame()).toContain('New instance "team"')
    expect(screen.frame()).toContain('Folder  ❯ ~/.claude-team')
    expect(screen.frame()).toContain('A new folder. Claude Code creates it')
    await screen.press(...'-existing')
    expect(screen.frame()).toContain('An existing folder. It stays where it is')
    await screen.press(KEY.enter)
    expect(screen.added).toEqual([{ name: 'team', configDir: `${HOME}/.claude-team-existing` }])
    // Back on the list, on the new instance.
    expect(screen.frame()).toContain('❯ 2  team')
  })

  test('a folder adds the one that is there, under a name you can set', async () => {
    const screen = open([instance('work')])
    await screen.press('n', ...'~/.claude-team-existing')
    expect(screen.frame()).toContain(
      'The existing folder ~/.claude-team-existing, as instance "existing"',
    )
    await screen.press(KEY.enter)
    // The folder gave a name. It is only a suggestion.
    expect(screen.frame()).toContain('Name the instance')
    expect(screen.frame()).toContain('Name  ❯ existing')
    expect(screen.frame()).toContain('It can be renamed later, under Manage on its page.')
    await screen.press(...Array(8).fill('\u007F'), ...'client', KEY.enter)
    expect(screen.added).toEqual([{ name: 'client', configDir: `${HOME}/.claude-team-existing` }])
    expect(screen.frame()).toContain('❯ 2  client')
  })

  test('a refused name shows why, and nothing is added', async () => {
    const screen = open([instance('work')])
    await screen.press('n', ...'auth', KEY.enter, KEY.enter)
    expect(screen.frame()).toContain(
      '"auth" is a claude command, so it cannot be an instance name.',
    )
    expect(screen.added).toEqual([])
    // Esc goes back a step at a time, and never quits from here.
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Name or folder')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Choose an instance')
    expect(screen.results).toEqual([])
  })

  test('editing: backspace, and nothing typed is refused', async () => {
    const screen = open([instance('work')])
    await screen.press('n', KEY.enter)
    expect(screen.frame()).toContain('Type a name, such as work')
    await screen.press(...'teamx', '\u007F')
    expect(screen.frame()).toContain('Name or folder  ❯ team')
  })
})

describe('folders that are not instances yet', () => {
  test('one is pointed out on the first screen, with the key that adds it', async () => {
    const screen = open([instance('work')], { candidates: [candidate('side')] })
    await Bun.sleep(40)
    expect(screen.frame()).toContain('+  Found on this machine: ~/.claude-side · f adds it')
    await screen.press('f')
    expect(screen.frame()).toContain('Found 1 Claude Code folder')
    await screen.press(KEY.enter)
    expect(screen.added.map((draft) => draft.name)).toEqual(['side'])
    // Added, so there is nothing left to point out.
    await Bun.sleep(40)
    expect(screen.frame()).toContain('2  side')
    expect(screen.frame()).not.toContain('Found on this machine')
  })

  test('several are counted, and with none there is no line', async () => {
    const several = open([instance('work')], { candidates: [candidate('one'), candidate('two')] })
    await Bun.sleep(40)
    expect(several.frame()).toContain(
      '+  Found on this machine: 2 more Claude Code folders · f adds them',
    )
    const none = open([instance('work')])
    await Bun.sleep(40)
    expect(none.frame()).not.toContain('Found on this machine')
  })
})

describe('managing an instance', () => {
  const two = () => [instance('work', { defaultFlags: ['--model', 'opus'] }), instance('scratch')]
  /** At home, on the page of the instance under the pointer, then its settings. */
  const manage = async (start: Instance[], ...before: string[]) => {
    const screen = open(start, { home: {} })
    await screen.press(...before, KEY.enter, 'm')
    await Bun.sleep(40)
    return screen
  }

  test("m on an instance's page says where it is and what can be done with it", async () => {
    const screen = await manage(two())
    const frame = screen.frame()
    expect(frame).toContain('Manage instance "work"')
    expect(frame).toContain('~/.claude-work')
    expect(frame).toContain('❯ 1.  Rename it                  its folder stays where it is')
    expect(frame).toContain('  2.  Change its default flags   now: --model opus')
    expect(frame).toContain(
      '  3.  Remove it from Metaclaude  its folder stays, with everything in it',
    )
    // It is the default already, so that is not offered.
    expect(frame).not.toContain('Make it the default')
  })

  test("renaming leads back to the instance's page, under its new name", async () => {
    const screen = await manage(two())
    await screen.press(KEY.enter)
    expect(screen.frame()).toContain('Rename instance "work"')
    expect(screen.frame()).toContain('New name  ❯ work')
    expect(screen.frame()).toContain('Only the name changes.')
    await screen.press(...Array(4).fill('\u007F'), ...'job')
    expect(screen.frame()).toContain('You will start it with: mclaude job')
    await screen.press(KEY.enter)
    await Bun.sleep(40)
    expect(screen.actions).toEqual(['rename work job'])
    expect(screen.frame()).toContain('Instance "job"')
    expect(screen.frame()).toContain('✔ "work" is "job" now. Start it with: mclaude job')
    // The folder is the same one.
    expect(screen.frame()).toContain('~/.claude-work')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('❯ 1  job ✔')
  })

  test('a name that cannot be used says why, and the instance keeps its name', async () => {
    const screen = await manage(two())
    await screen.press(KEY.enter, ...Array(4).fill('\u007F'), ...'scratch', KEY.enter)
    expect(screen.frame()).toContain('An instance named "scratch" already exists.')
    await screen.press(...Array(7).fill('\u007F'), ...'Work Stuff', KEY.enter)
    expect(screen.frame()).toContain('cannot be an instance name')
    expect(screen.actions).toEqual([])
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Manage instance "work"')
  })

  test('another instance can be made the default', async () => {
    const screen = await manage(two(), KEY.down)
    expect(screen.frame()).toContain('Manage instance "scratch"')
    expect(screen.frame()).toContain('  2.  Make it the default        now: work')
    await screen.press('2')
    expect(screen.actions).toEqual(['default scratch'])
    expect(screen.frame()).toContain('✔ "scratch" is the default instance now.')
    expect(screen.frame()).not.toContain('Make it the default')
  })

  test('default flags are typed as one line, quotes and all, and an empty line clears them', async () => {
    const screen = await manage(two())
    await screen.press('2')
    expect(screen.frame()).toContain('Default flags of "work"')
    expect(screen.frame()).toContain('Flags  ❯ --model opus')
    await screen.press(...' --append-system-prompt "be brief"', KEY.enter)
    expect(screen.actions).toEqual([
      'flags work ["--model","opus","--append-system-prompt","be brief"]',
    ])
    expect(screen.frame()).toContain('now: --model opus --append-system-prompt "be brief"')

    await screen.press('2', ...Array(60).fill('\u007F'), KEY.enter)
    expect(screen.actions.at(-1)).toBe('flags work []')
    expect(screen.frame()).toContain('✔ "work" has no default flags now.')
    expect(screen.frame()).toContain('❯ 2.  Change its default flags   now: none')
  })

  test('an open quote in the flags is refused, and nothing is saved', async () => {
    const screen = await manage(two())
    await screen.press('2', ...Array(20).fill('\u007F'))
    await screen.press(...'--model "opus', KEY.enter)
    expect(screen.frame()).toContain('A quote is left open')
    expect(screen.actions).toEqual([])
  })

  test('removing asks first, says the folder stays, and Esc keeps the instance', async () => {
    const screen = await manage(two())
    await screen.press('3')
    const frame = screen.frame().replace(/\s+/g, ' ')
    expect(frame).toContain('Remove "work" from Metaclaude?')
    expect(frame).toContain('Its folder ~/.claude-work is not touched')
    expect(screen.frame()).toContain('❯ 1.  Keep it')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Manage instance "work"')
    expect(screen.actions).toEqual([])

    await screen.press('3', KEY.down, KEY.enter)
    await Bun.sleep(40)
    expect(screen.actions).toEqual(['remove work'])
    // Back on the first screen, which says what happened and shows what is left.
    expect(screen.frame()).toContain('Choose an instance')
    expect(screen.frame()).toContain('✔ Removed "work" from Metaclaude. Its folder is untouched.')
    expect(screen.frame()).toContain('❯ 1  scratch ✔')
    expect(screen.frame()).not.toContain('2  ')
  })

  test('Esc goes back a step at a time: settings, the instance, the first screen', async () => {
    const screen = await manage(two())
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Instance "work"')
    expect(screen.frame()).toContain('1.  New session')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Choose an instance')
    expect(screen.results).toEqual([])
  })

  test('removing the last instance leads to where a first run starts', async () => {
    const screen = await manage([instance('work')])
    await screen.press('3', KEY.down, KEY.enter)
    await Bun.sleep(40)
    expect(screen.frame()).toContain('Welcome to Metaclaude')
  })
})

describe('first run and finding instances', () => {
  const found = [
    candidate('claude', { configDir: `${HOME}/.claude`, source: 'the default folder' }),
    candidate('cb', {
      source: 'alias cb in ~/.zshrc',
      env: { CLAUDE_CODE_USE_BEDROCK: '1' },
      defaultFlags: ['--model', 'opus'],
    }),
    candidate('ck', { passEnv: ['ANTHROPIC_API_KEY'], inlineSecrets: ['ANTHROPIC_API_KEY'] }),
  ]

  test('with no instances it opens on what it found, all selected', async () => {
    const screen = open([], { candidates: found })
    const frame = screen.frame()
    expect(frame).toContain('Welcome to Metaclaude')
    expect(frame).toContain('Found 3 Claude Code folders. Select the ones to add.')
    expect(frame).toContain('❯ 1.  [✔] claude  ~/.claude     the default folder')
    expect(frame).toContain('alias cb in ~/.zshrc · CLAUDE_CODE_USE_BEDROCK=1 · --model opus')
    expect(frame).toContain(
      '⚠ Its shell line holds ANTHROPIC_API_KEY. Metaclaude never copies a credential',
    )
    expect(frame).toContain('4.  Add one by name or folder…')
    expect(frame).toContain('Sessions started from the VS Code extension or the desktop app')
    expect(frame).toContain('Space to select · Enter to add 3 · Esc to quit')
  })

  test('Space deselects, Enter adds the rest with their variables and flags', async () => {
    const screen = open([], { candidates: found })
    await screen.press(KEY.down, KEY.down, KEY.space)
    expect(screen.frame()).toContain('3.  [ ] ck')
    expect(screen.frame()).toContain('Enter to add 2')
    await screen.press(KEY.enter)
    expect(screen.added).toEqual([
      { name: 'claude', configDir: `${HOME}/.claude`, env: {}, passEnv: [], defaultFlags: [] },
      {
        name: 'cb',
        configDir: `${HOME}/.claude-cb`,
        env: { CLAUDE_CODE_USE_BEDROCK: '1' },
        passEnv: [],
        defaultFlags: ['--model', 'opus'],
      },
    ])
    // Two instances were added on a first run, so the sharing choice comes first.
    expect(screen.frame()).toContain('Which instances share?')
    await screen.press(KEY.enter)
    expect(screen.frame()).toContain('Choose an instance')
    expect(screen.frame()).toContain('❯ 1  claude ✔')
    expect(screen.results).toEqual([])
  })

  test('nothing selected is not an answer, and Esc on a first run quits', async () => {
    const screen = open([], { candidates: [found[0] as Candidate] })
    await screen.press(KEY.space, KEY.enter)
    expect(screen.frame()).toContain('Nothing is selected')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.results).toEqual([{ kind: 'quit' }])
  })

  test('nothing found leads to adding by hand', async () => {
    const screen = open([], { candidates: [] })
    expect(screen.frame()).toContain('No Claude Code folders were found')
    await screen.press(KEY.enter)
    expect(screen.frame()).toContain('New instance')
  })

  test('from the list, finding shows only folders that are not instances yet', async () => {
    const screen = open([instance('cb')], { candidates: found })
    await screen.press('f')
    expect(screen.frame()).toContain('Find instances')
    expect(screen.frame()).toContain('Found 2 Claude Code folders')
    expect(screen.frame()).not.toContain('[✔] cb')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Choose an instance')
  })

  test('a refused candidate shows the reason', async () => {
    const screen = open([], {
      candidates: [candidate('bad', { defaultFlags: ['--settings', '{"env":{"MY_TOKEN":"x"}}'] })],
    })
    await screen.press(KEY.enter)
    expect(screen.frame()).toContain('looks like it holds a credential')
    expect(screen.added).toEqual([])
    expect(() => {
      throw new UserError('x')
    }).toThrow()
  })
})

describe('what the instances hold', () => {
  const conversation: Item = {
    // The exact form the parts pass to each other, and the form people read.
    id: 'work/transcript/3f2a91c4',
    display: 'work/conversation/3f2a91c4',
    kind: 'transcript',
    instance: 'work',
    label: '3f2a91c4 Nightly import job fails',
    size: '5.0 KB',
    date: '2026-11-20',
    attached: false,
    pinned: false,
    useFor: '',
    warning: 'Claude Code deletes it in about 3 days. Archive it to keep it.',
  }
  const skill: Item = {
    id: 'work/skill/release-notes',
    display: 'work/skill/release-notes',
    kind: 'skill',
    instance: 'work',
    label: 'release-notes: Writes release notes',
    size: '250 B',
    date: '2026-12-01',
    attached: false,
    pinned: true,
    useFor: '',
  }
  const loose: Item = {
    ...skill,
    id: 'work/skill/deploy-check',
    display: 'work/skill/deploy-check',
    label: 'deploy-check: Checks a deploy',
    pinned: false,
  }
  /** Opens the library with one instance, and waits for it to have read. */
  const openBrowser = async () => {
    const screen = open([instance('work')], { assets: [conversation, skill] })
    await screen.press('l')
    await Bun.sleep(60)
    return screen
  }
  const type = async (screen: Awaited<ReturnType<typeof openBrowser>>, ...keys: string[]) => {
    await screen.press(...keys)
    await Bun.sleep(60)
  }

  test('is a tree: what is pinned, then each instance with what it holds by kind', async () => {
    const screen = await openBrowser()
    const frame = screen.frame()
    expect(frame).toContain('Metaclaude library')
    expect(frame).not.toContain('Metaclaude library ·')
    expect(frame).toContain('Type to search names and contents')
    expect(frame).toContain('❯ ▾ Pinned for every session  1')
    expect(frame).toContain('● release-notes: Writes release notes')
    // The only instance is open from the start.
    expect(frame).toContain('▾ work')
    expect(frame).toContain('▸ Memory files  0')
    expect(frame).toContain('▸ Skills  1')
    expect(frame).toContain('▸ Conversations  1')
    // The keys line says what Enter does where the cursor is: on a node here, on a file below.
    expect(frame).toContain('↑↓ move · Enter close · ← back · type to search · Esc back')
    // No file of a kind is listed until the kind is opened.
    expect(frame).not.toContain('Nightly import job fails')
  })

  test('the arrows open a kind and Right opens a file to read, with Esc going back a step at a time', async () => {
    const screen = await openBrowser()
    // Pinned, its one file, work, Memory files, Skills, Conversations.
    await type(screen, KEY.down, KEY.down, KEY.down, KEY.down, KEY.down, KEY.right)
    expect(screen.frame()).toContain('❯   ▾ Conversations  1')
    expect(screen.frame()).toContain('3f2a91c4 Nightly import job fails  ⚠  5.0 KB · 2026-11-20')
    await type(screen, KEY.down)
    // The row under the cursor says more about the file.
    expect(screen.frame()).toContain(
      'Claude Code deletes it in about 3 days. Archive it to keep it.',
    )
    expect(screen.frame()).toContain('↑↓ move · Enter actions · → read · ← back')

    await type(screen, KEY.right)
    await Bun.sleep(200)
    let frame = screen.frame()
    expect(frame).toContain('Type to find in this file')
    expect(frame).toContain('The importer skips empty files now.')
    expect(frame).toContain('line 1 of 4')
    // Typing finds in the file, whatever the case.
    await type(screen, ...'IMPORTER')
    await Bun.sleep(250)
    expect(screen.frame()).toContain('match 1 of 1')

    await type(screen, KEY.escape)
    await Bun.sleep(150)
    frame = screen.frame()
    expect(frame).not.toContain('Type to find in this file')
    expect(frame).toContain('❯       3f2a91c4 Nightly import job fails')
    await type(screen, KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('n  New instance')
  })

  test('typing searches everything, and a result is read with the words looked for', async () => {
    const screen = await openBrowser()
    await type(screen, ...'night')
    await Bun.sleep(500)
    let frame = screen.frame()
    expect(frame).toContain('Search  night▌')
    expect(frame).toContain('work › Conversations')
    expect(frame).toContain('❯     3f2a91c4 Nightly import job fails')
    expect(frame).not.toContain('Pinned for every session')
    // Enter lists what can be done with it, reading first.
    await type(screen, KEY.enter)
    expect(screen.frame()).toContain('❯ Read it')
    await type(screen, KEY.enter)
    await Bun.sleep(250)
    // The words looked for are carried into the file, where its heading holds them.
    expect(screen.frame()).toContain('Find  night▌   match 1 of 1')

    // Esc leaves the file, then the search.
    await type(screen, KEY.escape)
    await Bun.sleep(150)
    await type(screen, KEY.escape)
    await Bun.sleep(150)
    frame = screen.frame()
    expect(frame).toContain('Pinned for every session')
    expect(frame).toContain('Type to search names and contents')
  })

  test('Enter opens the actions of a file: read, pin with a few words, unpin, summarize, archive', async () => {
    const screen = await openBrowser()
    await type(
      screen,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.right,
      KEY.down,
      KEY.enter,
    )
    let frame = screen.frame()
    expect(frame).toContain('❯ Read it')
    expect(frame).toContain('Pin: attach it in every session')
    expect(frame).toContain('Summarize: write a summary to attach in its place')
    expect(frame).toContain('Archive a copy that outlives the cleanup')
    // The launcher has no session, so nothing is attached from here.
    expect(frame).not.toContain('Attach to this session')
    // This screen was not opened as home, so it does not offer to resume either.
    expect(frame).not.toContain('Resume')
    expect(frame).toContain('↑↓ choose · Enter do it · ← cancel · Esc back')

    await type(screen, KEY.down, KEY.enter)
    expect(screen.frame()).toContain('What should Claude use it for?')
    await type(screen, ...'the fix', KEY.enter)
    await Bun.sleep(150)
    expect(screen.actions).toEqual(['pin work/transcript/3f2a91c4 the fix'])
    frame = screen.frame()
    expect(frame).toContain('Did pin work/conversation/3f2a91c4.')
    expect(frame).toContain('Pinned for every session  2')

    // The skill is pinned already: its menu offers to unpin, and asks nothing.
    await type(screen, KEY.home, KEY.down, KEY.down)
    expect(screen.frame()).toContain('❯   ● release-notes: Writes release notes')
    await type(screen, KEY.enter, KEY.down)
    expect(screen.frame()).toContain('❯ Unpin: stop attaching it in every session')
    await type(screen, KEY.enter)
    await Bun.sleep(150)
    expect(screen.actions.at(-1)).toBe('unpin work/skill/release-notes')
  })

  test('at home, the actions of a conversation include going back into it', async () => {
    const screen = open([instance('work')], { home: {}, assets: [conversation, skill] })
    await screen.press('l')
    await Bun.sleep(60)
    await type(
      screen,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.right,
      KEY.down,
      KEY.enter,
    )
    const frame = screen.frame()
    expect(frame).toContain('❯ Read it')
    expect(frame).toContain('Resume: go back into this conversation')
    await type(screen, KEY.down, KEY.down, KEY.down, KEY.enter)
    expect(screen.results).toEqual([{ kind: 'launch', instance: 'work', resume: '3f2a91c4' }])
  })

  /** At home, in the library, on the list of what can be done with the one conversation. */
  const onConversation = async (start: Instance[]) => {
    const screen = open(start, { home: {}, assets: [conversation, skill] })
    await screen.press('l')
    await Bun.sleep(60)
    // Pinned, its one file, then the instances, closed while there are several: down to "work", and open it.
    const toWork = 2 + start.findIndex((item) => item.name === 'work')
    await type(screen, ...Array.from({ length: toWork }, () => KEY.down), KEY.right)
    // Memory files, Skills, Conversations: open those, and Enter on the one conversation.
    await type(screen, KEY.down, KEY.down, KEY.down, KEY.right)
    await type(screen, KEY.down, KEY.enter)
    return screen
  }

  test('at home, a conversation can be attached to a new session: the instance is asked, its own first', async () => {
    const screen = await onConversation([
      instance('personal'),
      instance('work'),
      instance('bedrock', { isolated: true }),
    ])
    let frame = screen.frame()
    // The move comes right after reading: it is what the library is opened for.
    expect(frame).toMatch(
      /❯ Read it +│\n │ +New session with this attached +│\n │ +Pin: attach it in every session/,
    )
    await type(screen, KEY.down, KEY.enter)
    await Bun.sleep(60)
    frame = screen.frame()
    expect(frame).toContain('New session with this attached')
    expect(frame).toContain('work/conversation/3f2a91c4: 3f2a91c4 Nightly import job fails')
    expect(frame).toContain('It starts in ~/work/importer, the folder the conversation ran in.')
    // Its own instance is first, whatever the order of the instances. One that shares follows.
    expect(frame).toContain("❯ 1.  work      ~/.claude-work · the conversation's own")
    expect(frame).toContain('  2.  personal  ~/.claude-personal')
    // An isolated instance is not a row, and the dialog says why.
    expect(frame).not.toMatch(/\d\. {2}bedrock/)
    expect(frame).toContain('Not offered: bedrock. An isolated instance shares nothing.')
    expect(frame.trimEnd().split('\n').at(-1)?.trim()).toBe(
      '↑/↓ to navigate · Enter to start · Esc to go back',
    )
    await type(screen, KEY.down, KEY.enter)
    expect(screen.results).toEqual([
      {
        kind: 'launch',
        instance: 'personal',
        attach: 'work/transcript/3f2a91c4',
        folder: '/home/user/work/importer',
      },
    ])
  })

  test('Esc on that question goes back to the library as it was', async () => {
    const screen = await onConversation([instance('work'), instance('personal')])
    await type(screen, KEY.down, KEY.enter)
    await Bun.sleep(60)
    expect(screen.frame()).toContain('Choose the instance to start it in.')
    await type(screen, KEY.escape)
    await Bun.sleep(60)
    const frame = screen.frame()
    // The tree is open where it was, with the pointer on the conversation, and nothing started.
    expect(frame).toContain('Metaclaude library')
    expect(frame).toMatch(/❯ +3f2a91c4 Nightly import job fails/)
    expect(frame).not.toContain('Choose the instance to start it in.')
    expect(screen.results).toEqual([])
    // The keys are the library's again.
    await type(screen, KEY.enter)
    expect(screen.frame()).toContain('❯ Read it')
  })

  test('a conversation of an isolated instance starts in that instance only', async () => {
    const screen = await onConversation([
      instance('work', { isolated: true }),
      instance('personal'),
    ])
    await type(screen, KEY.down, KEY.enter)
    await Bun.sleep(60)
    const frame = screen.frame()
    expect(frame).toContain("❯ 1.  work  ~/.claude-work · the conversation's own")
    expect(frame).not.toMatch(/\d\. {2}personal/)
    expect(frame).toContain('Not offered: personal. An isolated instance shares nothing.')
    await type(screen, KEY.enter)
    expect(screen.results).toEqual([
      {
        kind: 'launch',
        instance: 'work',
        attach: 'work/transcript/3f2a91c4',
        folder: '/home/user/work/importer',
      },
    ])
  })

  test('where the screen only asks for an instance, no session is offered from the library', async () => {
    // A command was typed, and the screen asks which instance it runs in. That is all it starts.
    const screen = open([instance('work')], {
      args: ['-p', 'hello'],
      assets: [conversation, skill],
    })
    await screen.press('l')
    await Bun.sleep(60)
    await type(
      screen,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.down,
      KEY.right,
      KEY.down,
      KEY.enter,
    )
    const frame = screen.frame()
    expect(frame).toContain('❯ Read it')
    expect(frame).not.toContain('New session with this attached')
    expect(frame).not.toContain('Resume: go back into this conversation')
  })

  test('p opens the library to pin: Enter on an item pins it, and the count on the first screen follows', async () => {
    const screen = open([instance('work')], { assets: [conversation, skill, loose], pinned: 1 })
    await Bun.sleep(40)
    expect(screen.frame()).toContain('Library   1 pinned for every session')
    await screen.press('p')
    await Bun.sleep(80)
    let frame = screen.frame()
    expect(frame).toContain('Metaclaude library · pin an item')
    // Pinned, its one file, work, Memory files, Skills: open it, and go to the skill that is not pinned.
    await screen.press(KEY.down, KEY.down, KEY.down, KEY.down, KEY.right)
    await Bun.sleep(80)
    await screen.press(KEY.down, KEY.down)
    await Bun.sleep(60)
    frame = screen.frame()
    expect(frame).toContain('❯       deploy-check: Checks a deploy')
    expect(frame).toContain('Enter pin or unpin · → read')
    await screen.press(KEY.enter)
    await Bun.sleep(150)
    // No list of actions was shown: the item is pinned.
    expect(screen.actions).toEqual(['pin work/skill/deploy-check'])
    expect(screen.frame()).toContain('Did pin work/skill/deploy-check.')
    // On a pinned item the same key takes the pin away.
    await screen.press(KEY.home, KEY.down)
    await Bun.sleep(60)
    await screen.press(KEY.enter)
    await Bun.sleep(150)
    expect(screen.actions.at(-1)).toBe('unpin work/skill/release-notes')
  })

  test('with several instances every one is a node, closed until it is opened', async () => {
    const screen = open([instance('work'), instance('home')], { assets: [conversation, skill] })
    await screen.press('l')
    await Bun.sleep(60)
    const frame = screen.frame()
    expect(frame).toContain('▸ work')
    expect(frame).toContain('▸ home')
    expect(frame).not.toContain('Conversations')
  })

  test('Esc in the tree goes back to the instances screen', async () => {
    const screen = await openBrowser()
    await type(screen, KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Choose an instance')
    expect(screen.frame()).toContain('n  New instance')
  })
})

describe('sharing and warnings', () => {
  test('the sharing choice is offered with two instances, and saved', async () => {
    const screen = open([instance('work'), instance('home')])
    await screen.press('s')
    expect(screen.frame()).toContain('Which instances share?')
    expect(screen.frame()).toContain('❯ 1.  [✔] work')
    await screen.press(KEY.down, KEY.space)
    expect(screen.frame()).toContain('2.  [ ] home')
    await screen.press(KEY.enter)
    expect(screen.actions).toEqual(['isolated home'])
    // The row of that instance says so in one word.
    expect(screen.frame()).toMatch(/2 {2}home .* isolated/)
    expect(screen.frame()).not.toContain('shares nothing')
  })

  test('after a first run with several instances, the sharing choice comes up by itself', async () => {
    const screen = open([], { candidates: [candidate('one'), candidate('two')] })
    await screen.press(KEY.enter)
    expect(screen.frame()).toContain('Which instances share?')
    await screen.press(KEY.enter)
    expect(screen.frame()).toContain('Choose an instance')
  })

  test('a folder macOS protects, and a folder on a Windows drive, are pointed out', async () => {
    const screen = open([instance('guarded')], {
      notice: 'The Metaclaude folder is on a Windows drive.',
    })
    await Bun.sleep(20)
    expect(screen.frame()).toContain('⚠ It is inside a folder macOS protects.')
    expect(screen.frame()).toContain('⚠ The Metaclaude folder is on a Windows drive.')
  })
})

describe('home: choose an instance, then what to do in it', () => {
  const idOf = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
  /** Sessions of "work", a few minutes apart, newest first. */
  const sessions = (count: number, of = 'work'): RecentSession[] =>
    Array.from({ length: count }, (_, n) => ({
      sessionId: idOf(n),
      instance: of,
      label: n === 0 ? 'Nightly import job breaks on empty files' : `Session ${n}`,
      folder: n === 2 ? '~/gone/project' : '~/work/importer',
      folderGone: n === 2,
      branch: 'main',
      size: 2_400_000,
      lastActive: NOW.getTime() - n * 45 * 60_000,
    }))
  const found: Item = {
    id: `work/transcript/${idOf(7)}`,
    display: 'work/conversation/00000007',
    kind: 'transcript',
    instance: 'work',
    label: '00000007 Monday sync',
    size: '412 KB',
    date: '2026-11-20',
    attached: false,
    pinned: false,
    useFor: '',
    match: '…we settled on seven retry attempts…',
  }
  const two = () => [instance('work'), instance('scratch')]
  /** At home, on the page of the first instance. */
  const onPage = async (options: Parameters<typeof open>[1] = {}, start = two()) => {
    const screen = open(start, { home: {}, ...options })
    await screen.press(KEY.enter)
    await Bun.sleep(40)
    return screen
  }

  test('the first screen holds the instances and the tools, and says what Enter does', async () => {
    const screen = open(two(), { home: {} })
    const frame = screen.frame()
    expect(frame).toContain('Choose an instance')
    expect(frame).toContain(
      'Enter opens it: new session, resume, incognito, settings. ✔ is the default.',
    )
    // What is done in an instance is on its own page, not on this screen.
    expect(frame).not.toContain('Resume a session')
    expect(frame).not.toContain('Incognito session')
    expect(frame).not.toContain('Manage')
    expect(frame).toContain(
      '↑↓ move · Enter or 1-2 open an instance · a letter opens its row · Esc quit',
    )
    // The arrows go from the instances straight on to the tools.
    await screen.press(KEY.down, KEY.down)
    expect(screen.frame()).toContain('❯ l  Open the library')
    expect(screen.results).toEqual([])
  })

  test('Enter opens the instance: what can be done in it, then what can be done with it', async () => {
    const screen = open(
      [
        instance('work', { defaultFlags: ['--model', 'opus'], isolated: true }),
        instance('scratch'),
      ],
      { home: {} },
    )
    await screen.press(KEY.enter)
    await Bun.sleep(40)
    const frame = screen.frame()
    expect(frame).toContain('Instance "work"')
    expect(frame).toContain('~/.claude-work · claude.ai login · the default instance · isolated')
    expect(frame).toContain('Every session here starts with: --model opus')
    const lines = frame.split('\n').map((line) => line.trim())
    const first = lines.indexOf('❯ 1.  New session         start Claude Code in this instance')
    expect(first).toBeGreaterThan(0)
    expect(lines[first + 1]).toBe('2.  Resume a session    pick up a conversation where it stopped')
    expect(lines[first + 2]).toBe(
      '3.  Incognito session   starts empty; nothing is saved unless you say so',
    )
    // The instance's own settings stand apart, under a letter.
    expect(lines[first + 3]).toBe('')
    expect(lines[first + 4]).toBe(
      'm   Manage              rename, make default, default flags, remove',
    )
    expect(screen.results).toEqual([])
  })

  test('a number opens that instance too, and Esc on its page goes back with the pointer on it', async () => {
    const screen = open(two(), { home: {} })
    await screen.press('2')
    await Bun.sleep(40)
    expect(screen.frame()).toContain('Instance "scratch"')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('❯ 2  scratch')
    expect(screen.results).toEqual([])
  })

  test('a new session is Enter on the page, or its number', async () => {
    const byEnter = await onPage()
    await byEnter.press(KEY.enter)
    expect(byEnter.results).toEqual([{ kind: 'launch', instance: 'work' }])
    const byNumber = open(two(), { home: {} })
    await byNumber.press('2', '1')
    expect(byNumber.results).toEqual([{ kind: 'launch', instance: 'scratch' }])
  })

  test('the arrows go through the page, and the letter opens the settings from anywhere', async () => {
    const screen = await onPage()
    await screen.press(KEY.down, KEY.down, KEY.down)
    expect(screen.frame()).toContain('❯ m   Manage')
    await screen.press(KEY.down)
    expect(screen.frame()).toContain('❯ 1.  New session')
    await screen.press('M')
    expect(screen.frame()).toContain('Manage instance "work"')
  })

  test('every screen fills the window: it starts at the top, and its hints are the last line', async () => {
    // The test window is 24 lines. A screen takes all but the last, which stays free.
    const filled = (frame: string, hints: string) => {
      const lines = frame.split('\n')
      expect(lines).toHaveLength(23)
      expect(lines[0]).toContain('Metaclaude 0.1.0')
      expect(lines.at(-1)?.trim()).toBe(hints)
      // What is left of the window is above the hints, not under them.
      expect(lines.at(-2)?.trim()).toBe('')
    }
    const screen = open(two(), { home: {}, sessions: sessions(3) })
    await Bun.sleep(30)
    filled(
      screen.frame(),
      '↑↓ move · Enter or 1-2 open an instance · a letter opens its row · Esc quit',
    )
    await screen.press(KEY.enter)
    await Bun.sleep(40)
    filled(screen.frame(), '↑/↓ to navigate · Enter to choose · Esc to go back')
    await screen.press('3')
    await Bun.sleep(120)
    filled(screen.frame(), '↑/↓ to navigate · Enter to start · Esc to go back')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    await screen.press('2')
    await Bun.sleep(120)
    filled(screen.frame(), '↑↓ move · Enter resume · → new session with it attached · Esc back')
    // The right arrow opens the two things that can be done with a session, with a line of keys of its own.
    await screen.press(KEY.right)
    await Bun.sleep(60)
    filled(screen.frame(), '↑↓ move · Enter choose · ← back to the list')
    await screen.press(KEY.left)
    await Bun.sleep(60)
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    await screen.press('n')
    filled(screen.frame(), 'Enter to continue · Esc to go back')
  })

  test('when a command was typed and only the instance is missing, Enter starts it there', async () => {
    const screen = open(two(), { args: ['--model', 'opus'] })
    expect(screen.frame()).toContain('Choose an instance')
    expect(screen.frame()).toContain(
      "Enter starts claude --model opus with the instance's own login.",
    )
    await screen.press(KEY.down, KEY.enter)
    // No page in between: the command says what to run.
    expect(screen.results).toEqual([{ kind: 'launch', instance: 'scratch' }])
  })

  test('says that a session has ended, with the pointer on its instance', async () => {
    const screen = open(two(), { home: { focus: 'scratch', ended: true } })
    const frame = screen.frame()
    expect(frame).toContain('The session in "scratch" has ended.')
    expect(frame).toContain('❯ 2  scratch')
    // Enter opens that instance again, where the session can be resumed.
    await screen.press(KEY.enter, '2')
    await Bun.sleep(120)
    expect(screen.frame()).toContain('Resume a session in "scratch"')
  })

  test('says that a session runs on in the background, and how to step back in', async () => {
    const screen = open(two(), { home: { focus: 'scratch', background: ['7bfb06ed'] } })
    const frame = screen.frame()
    // Not "has ended": Claude Code came back, and the session did not end.
    expect(frame).not.toContain('has ended')
    expect(frame).toContain('The session is running in the background.')
    // The command that reaches this instance. Claude Code's own hint finds only the default folder.
    expect(frame).toContain('Step back in with: mclaude scratch attach 7bfb06ed.')
    expect(frame).toContain('❯ 2  scratch')
  })

  test('after an incognito session it says when nothing was saved', async () => {
    const nothing = open(two(), { home: { focus: 'work', ended: true, incognito: 'login' } })
    expect(nothing.frame()).toContain(
      'The incognito session in "work" has ended. Nothing of it was saved.',
    )
    // The other kind asked its own question at the end, so the screen adds nothing.
    const asked = open(two(), { home: { focus: 'work', ended: true, incognito: 'separate' } })
    expect(asked.frame()).toContain('The incognito session in "work" has ended.')
    expect(asked.frame()).not.toContain('Nothing of it was saved')
  })

  test('says why the last choice started nothing', async () => {
    const screen = open(two(), {
      home: { focus: 'work', problem: 'An incognito session of "work" is already running.' },
    })
    expect(screen.frame()).toContain('An incognito session of "work" is already running.')
    expect(screen.frame()).not.toContain('has ended')
  })

  test('in a window too short for it, the mark is one line', async () => {
    // The test window is 24 lines. Twelve instances and the tools do not fit under the full mark.
    const many = 'abcdefghijkl'.split('').map((name) => instance(name))
    const screen = open(many, { home: {} })
    await Bun.sleep(30)
    const frame = screen.frame()
    // The name and the versions share the mark's one line.
    expect(frame).toContain('█▜█▛█   Metaclaude 0.1.0 · ')
    expect(frame).not.toContain('Short sessions, all the context you need')
    expect(frame.split('\n').length).toBeLessThan(24)
    expect(frame).toContain('s  Sharing')
    // Twelve do not fit even so: a part of the list is shown, and the rest is counted.
    expect(frame).toContain('❯ 1  a ✔')
    expect(frame).toMatch(/↓ \d more/)
    expect(frame).not.toContain('12  l')
    // The window follows the pointer, and a number still reaches an instance that is not shown.
    // Up from the first instance goes around: through the five rows under the list, to the last instance.
    await screen.press(KEY.up, KEY.up, KEY.up, KEY.up, KEY.up, KEY.up)
    expect(screen.frame()).toContain('❯ 12  l')
    expect(screen.frame()).toMatch(/↑ \d more/)
    expect(screen.frame().split('\n').length).toBeLessThan(24)
    await screen.press('1')
    await Bun.sleep(40)
    expect(screen.frame()).toContain('Instance "a"')
  })

  test('resume lists the sessions of that instance, newest first, and Enter resumes one', async () => {
    const screen = await onPage({ sessions: [...sessions(5), ...sessions(2, 'scratch')] })
    await screen.press('2')
    await Bun.sleep(120)
    const frame = screen.frame()
    expect(frame).toContain('Resume a session in "work"')
    expect(frame).toContain('Search  Type to search names, IDs and what was said')
    expect(frame).toContain('❯ just now    Nightly import job breaks on empty files')
    expect(frame).toContain('  45 min ago  Session 1')
    expect(frame).toContain('~/work/importer')
    // A session whose folder is gone says so: it will resume somewhere else.
    expect(frame).toContain('~/gone/project (gone)')
    expect(frame).toContain('  3 h ago     Session 4')
    // Five sessions of this instance, and none of the other one.
    expect(frame.match(/ago|just now/g)).toHaveLength(5)
    await screen.press(KEY.down, KEY.enter)
    expect(screen.results).toEqual([{ kind: 'launch', instance: 'work', resume: idOf(1) }])
  })

  test('the right arrow on a session opens two rows: resume it, or a new session with it attached', async () => {
    const screen = await onPage({ sessions: sessions(5) })
    await screen.press('2')
    await Bun.sleep(120)
    let frame = screen.frame()
    expect(frame).toContain(
      'Newest first. Enter resumes one in the folder it ran in. → starts a new session with it attached.',
    )
    await screen.press(KEY.down, KEY.right)
    await Bun.sleep(60)
    frame = screen.frame()
    // The session is named, and the list is out of the way.
    expect(frame).toContain('Session 1')
    expect(frame).toContain('A session of "work".')
    expect(frame).toContain('❯ 1.  Resume it                       go back into this conversation')
    expect(frame).toContain(
      '  2.  New session with this attached  a fresh session that can look things up in it',
    )
    expect(frame).not.toContain('Session 4')
    // The left arrow goes back to the list, with the pointer where it was. Enter there still resumes.
    await screen.press(KEY.left)
    await Bun.sleep(60)
    expect(screen.frame()).toContain('❯ 45 min ago  Session 1')
    await screen.press(KEY.enter)
    expect(screen.results).toEqual([{ kind: 'launch', instance: 'work', resume: idOf(1) }])
  })

  test('the first of the two rows resumes, as Enter on the list does', async () => {
    const screen = await onPage({ sessions: sessions(5) })
    await screen.press('2')
    await Bun.sleep(120)
    await screen.press(KEY.right, KEY.enter)
    expect(screen.results).toEqual([{ kind: 'launch', instance: 'work', resume: idOf(0) }])
  })

  test('the second asks for the instance, and the session starts in the folder the conversation ran in', async () => {
    const screen = await onPage({ sessions: sessions(5) })
    await screen.press('2')
    await Bun.sleep(120)
    await screen.press(KEY.right, KEY.down, KEY.enter)
    await Bun.sleep(80)
    const frame = screen.frame()
    expect(frame).toContain('New session with this attached')
    expect(frame).toContain('work/conversation/00000000: Nightly import job breaks on empty files')
    expect(frame).toContain('It starts in ~/work/importer, the folder the conversation ran in.')
    expect(frame).toContain("❯ 1.  work     ~/.claude-work · the conversation's own")
    expect(frame).toContain('  2.  scratch  ~/.claude-scratch')
    // A number chooses, as in the other lists.
    await screen.press('2')
    expect(screen.results).toEqual([
      {
        kind: 'launch',
        instance: 'scratch',
        attach: `work/transcript/${idOf(0)}`,
        folder: '/home/user/work/importer',
      },
    ])
  })

  test('when that folder is gone, the question says so, and the session starts where mclaude was typed', async () => {
    const screen = await onPage({ sessions: sessions(5) })
    await screen.press('2')
    await Bun.sleep(120)
    // The third session ran in a folder that is gone.
    await screen.press(KEY.down, KEY.down, KEY.right, '2')
    await Bun.sleep(80)
    expect(screen.frame().replace(/\s+/g, ' ')).toContain(
      'The folder the conversation ran in, ~/gone/project, is gone. It starts in ~/here, the folder you are in.',
    )
    await screen.press(KEY.enter)
    // No folder is handed on: the launch stays in the folder mclaude was typed in.
    expect(screen.results).toEqual([
      { kind: 'launch', instance: 'work', attach: `work/transcript/${idOf(2)}` },
    ])
  })

  test('Esc on the question goes back to the list, and the row that reads on has no second key', async () => {
    const screen = await onPage({ sessions: sessions(45) })
    await screen.press('2')
    await Bun.sleep(120)
    await screen.press(KEY.down, KEY.right, KEY.down, KEY.enter)
    await Bun.sleep(80)
    expect(screen.frame()).toContain('Choose the instance to start it in.')
    await screen.press(KEY.escape)
    await Bun.sleep(80)
    let frame = screen.frame()
    expect(frame).toContain('Resume a session in "work"')
    expect(frame).toContain('❯ 45 min ago  Session 1')
    // On "Show older sessions" the right arrow does nothing.
    await screen.press(KEY.end, KEY.right)
    await Bun.sleep(60)
    frame = screen.frame()
    expect(frame).toContain('❯ Show older sessions')
    expect(frame).not.toContain('Resume it')
    expect(screen.results).toEqual([])
  })

  test('a conversation found by what was said in it has the same two rows', async () => {
    const screen = await onPage({ sessions: sessions(3), assets: [found] })
    await screen.press('2')
    await Bun.sleep(120)
    await screen.press(...'monday')
    await Bun.sleep(500)
    await screen.press(KEY.right, KEY.down, KEY.enter)
    await Bun.sleep(80)
    expect(screen.frame()).toContain('New session with this attached')
    await screen.press(KEY.enter)
    expect(screen.results).toEqual([
      {
        kind: 'launch',
        instance: 'work',
        attach: found.id,
        folder: '/home/user/work/importer',
      },
    ])
  })

  test('two sessions of one name are told apart by their branch and their size', async () => {
    // As after a conversation was sent to the background and the person went on in both.
    const [current, other, third] = sessions(3) as [RecentSession, RecentSession, RecentSession]
    const screen = await onPage({
      sessions: [
        { ...current, label: 'Importer rewrite', size: 6_500_000 },
        { ...other, label: 'Importer rewrite', branch: 'retry-budget', size: 1_300_000 },
        third,
      ],
    })
    await screen.press('2')
    await Bun.sleep(120)
    const frame = screen.frame()
    expect(frame).toContain('❯ just now    Importer rewrite  main · 6.2 MB')
    expect(frame).toContain('  45 min ago  Importer rewrite  retry-budget · 1.2 MB')
    // A name that only one session has needs nothing more.
    expect(frame).toMatch(/Session 2 +~\/gone\/project/)
    expect(frame).not.toMatch(/Session 2 +main/)
    // Each is its own row, and Enter resumes the one under the pointer.
    await screen.press(KEY.enter)
    expect(screen.results).toEqual([{ kind: 'launch', instance: 'work', resume: idOf(0) }])
  })

  test('a long list shows a window, and its last row reads older sessions', async () => {
    const screen = await onPage({ sessions: sessions(45) })
    await screen.press('2')
    await Bun.sleep(120)
    expect(screen.frame()).toMatch(/↓ \d+ more/)
    expect(screen.frame().split('\n').length).toBeLessThan(24)
    await screen.press(KEY.end)
    expect(screen.frame()).toContain('❯ Show older sessions')
    expect(screen.frame()).toContain('Session 39')
    expect(screen.frame()).not.toContain('Session 40')
    await screen.press(KEY.enter)
    await Bun.sleep(40)
    await screen.press(KEY.end)
    expect(screen.frame()).toContain('❯ 1 d ago     Session 44')
    expect(screen.frame()).not.toContain('Show older sessions')
    expect(screen.frame().split('\n').length).toBeLessThan(24)
  })

  test('typing searches that instance by what was said, and Enter resumes what it found', async () => {
    const elsewhere = { ...found, id: `scratch/transcript/${idOf(9)}`, instance: 'scratch' }
    const screen = await onPage({ sessions: sessions(5), assets: [found, elsewhere] })
    await screen.press('2')
    await Bun.sleep(120)
    await screen.press(...'monday')
    expect(screen.frame()).toContain('Searching every conversation…')
    await Bun.sleep(400)
    const frame = screen.frame()
    expect(frame).toContain('Search  monday')
    expect(frame).toContain('❯ 2026-11-20  00000007 Monday sync')
    expect(frame).toContain('…we settled on seven retry attempts…')
    expect(frame).not.toContain('Session 1')
    // The other instance has a conversation of that name too. It is not this instance's.
    expect(frame.match(/Monday sync/g)).toHaveLength(1)
    await screen.press(KEY.enter)
    expect(screen.results).toEqual([{ kind: 'launch', instance: 'work', resume: idOf(7) }])
  })

  test('a search that finds nothing says so, and Esc goes back a step at a time', async () => {
    const screen = await onPage({ sessions: sessions(3), assets: [found] })
    await screen.press('2')
    await Bun.sleep(120)
    await screen.press(...'zebra')
    await Bun.sleep(400)
    expect(screen.frame()).toContain('Nothing says "zebra".')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('❯ just now')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Instance "work"')
    await screen.press(KEY.escape)
    await Bun.sleep(150)
    expect(screen.frame()).toContain('Choose an instance')
    expect(screen.results).toEqual([])
  })

  test('an instance without sessions says so, and one only the archive has cannot be resumed', async () => {
    const archived = { ...found, id: 'work/transcript/dead0000-0000-4000-8000-000000000000' }
    const screen = await onPage({ assets: [archived] })
    await screen.press('2')
    await Bun.sleep(120)
    expect(screen.frame()).toContain('"work" has no session to go back to yet.')
    await screen.press(...'monday')
    await Bun.sleep(400)
    await screen.press(KEY.enter)
    expect(screen.frame()).toContain('It is only in the archive now.')
    expect(screen.results).toEqual([])
  })

  test('incognito asks one thing: what becomes of the conversation', async () => {
    const screen = await onPage()
    await screen.press('3')
    await Bun.sleep(120)
    const frame = screen.frame()
    expect(frame).toContain('Incognito session in "work"')
    expect(frame).toContain(
      'It starts empty: nothing pinned, no memory. What becomes of the conversation?',
    )
    // Either kind ends with its terminal, and the screen says so before one is chosen.
    expect(frame).toContain('It ends when you leave it: it cannot be sent to the background.')
    // Each kind says whose login it uses, and what state that login is in.
    const lines = frame.split('\n').map((line) => line.trim())
    const first = lines.indexOf('❯ 1.  Nothing is saved')
    expect(lines[first + 1]).toBe("Login: the instance's own (claude.ai login)")
    const second = lines.indexOf('2.  You decide at the end')
    expect(lines[second + 1]).toBe(
      'Login: its own, in a separate and empty folder (asks you to sign in the first time)',
    )
    // And, in plain words, what leaving the session does, and who asks.
    const text = frame.replace(/\s+/g, ' ')
    expect(text).toContain(
      'The conversation is never written to disk. When you leave the session with /exit, it is gone and cannot be resumed.',
    )
    expect(text).toContain("It runs in Claude Code's safe mode.")
    expect(text).toContain(
      'When you leave the session with /exit, Metaclaude asks you: save the conversation to the instance, where you can resume it, or delete it.',
    )
    // The one that needs no new login is where the pointer starts.
    await screen.press(KEY.enter)
    expect(screen.results).toEqual([{ kind: 'launch', instance: 'work', incognito: 'login' }])
  })

  test('the other kind is one arrow or its number away, and Esc leads back to the instance', async () => {
    const byArrow = await onPage()
    await byArrow.press('3', KEY.down)
    expect(byArrow.frame()).toContain('❯ 2.  You decide at the end')
    await byArrow.press(KEY.enter)
    expect(byArrow.results).toEqual([{ kind: 'launch', instance: 'work', incognito: 'separate' }])

    const byNumber = await onPage()
    await byNumber.press('3', '2')
    expect(byNumber.results).toEqual([{ kind: 'launch', instance: 'work', incognito: 'separate' }])

    const back = await onPage()
    await back.press('3', KEY.escape)
    await Bun.sleep(150)
    expect(back.frame()).toContain('Instance "work"')
    expect(back.results).toEqual([])
  })

  test('each kind shows the login it would really use', async () => {
    const bedrock = await onPage({}, [instance('bedrock')])
    await bedrock.press('3')
    await Bun.sleep(120)
    // Its separate folder needs no login of its own: the instance's variables say where to go.
    expect(bedrock.frame()).toContain(
      'Login: its own, in a separate and empty folder (Amazon Bedrock)',
    )
    const scratch = await onPage({}, [instance('scratch')])
    await scratch.press('3')
    await Bun.sleep(120)
    expect(scratch.frame()).toContain("Login: the instance's own (not logged in)")
  })

  test('the screens about one instance fit a window of 24 lines', async () => {
    const screen = await onPage()
    expect(screen.frame().split('\n').length).toBeLessThan(24)
    await screen.press('3')
    await Bun.sleep(120)
    expect(screen.frame().split('\n').length).toBeLessThan(24)
    expect(screen.frame()).toContain('█▜█▛█   Metaclaude 0.1.0 · ')
  })
})

describe('the words', () => {
  test('no frame that these tests drew holds a word that docs/design/spec.md rules out', () => {
    // This test is the last one, so it sees every frame the tests above looked at.
    expect(FRAMES.size).toBeGreaterThan(80)
    const found = [...FRAMES].flatMap((frame) =>
      ruledOut(frame).map((word) => `"${word}" in:\n${frame}`),
    )
    expect(found).toEqual([])
  })
})
