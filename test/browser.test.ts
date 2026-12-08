// The browser's behavior, with no screen: keys go in, and the next state, the
// requests and the rows of text come out. The pane and the launcher's screen
// both run exactly this.

import { describe, expect, test } from 'bun:test'
import {
  click,
  draw,
  EMPTY_MODEL,
  type Item,
  isUnder,
  type Line,
  type Model,
  press,
  type Request,
  START,
  settle,
  type Ui,
  withAttached,
  withoutNode,
} from '../plugin/hooks/browser/core.ts'
import { ruledOut } from './helpers/words.ts'

const SIZE = { columns: 100, rows: 24 }

const item = (kind: string, name: string, more: Partial<Item> = {}): Item => ({
  // The exact form the parts pass to each other, and the form people read.
  id: `work/${kind}/${name}`,
  display: kind === 'transcript' ? `work/conversation/${name.slice(0, 8)}` : `work/${kind}/${name}`,
  kind,
  instance: 'work',
  label: name,
  size: '1.0 KB',
  date: '2026-11-20',
  attached: false,
  pinned: false,
  useFor: '',
  ...more,
})

const CONVERSATION = item('transcript', '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b', {
  label: '3f2a91c4 Nightly import job fails',
})
const SKILL = item('skill', 'release-notes', { pinned: true, attached: true })

const MODEL: Model = {
  ...EMPTY_MODEL,
  instance: 'home',
  attached: [SKILL],
  instances: [
    {
      instance: 'home',
      kinds: [
        { kind: 'memory', count: 0 },
        { kind: 'skill', count: 0 },
        { kind: 'transcript', count: 0 },
        { kind: 'summary', count: 0 },
      ],
    },
    {
      instance: 'work',
      kinds: [
        { kind: 'memory', count: 3 },
        { kind: 'skill', count: 1 },
        { kind: 'transcript', count: 40 },
        { kind: 'summary', count: 0 },
      ],
    },
  ],
}

const text = (lines: Line[]) => lines.map((line) => line.map((span) => span.text).join(''))
/** Every screen these tests drew. The last test reads them all for words that are ruled out. */
const DRAWN = new Set<string>()
const screen = (ui: Ui, model: Model) => {
  const shown = text(draw(ui, model, SIZE)).join('\n')
  DRAWN.add(shown)
  return shown
}

/** Presses keys one after another, settling in between as a host does, and collects the requests. */
function type(ui: Ui, model: Model, keys: string[]): { ui: Ui; requests: Request[] } {
  const requests: Request[] = []
  let now = settle(ui, model, SIZE).ui
  for (const key of keys) {
    const step = press(now, model, { key }, SIZE)
    requests.push(...step.requests)
    now = settle(step.ui, model, SIZE).ui
  }
  return { ui: now, requests }
}

describe('the tree', () => {
  test("opens on what is attached and on the session's own instance", () => {
    const { ui } = settle(START, MODEL, SIZE)
    const shown = screen(ui, MODEL)
    expect(shown).toContain('❯ ▾ Attached to this session  1')
    expect(shown).toContain('● release-notes')
    expect(shown).toContain("▾ home  this session's instance")
    expect(shown).toContain('▸ Memory files  0')
    // Another instance stays closed until it is opened.
    expect(shown).toContain('▸ work')
    expect(shown).not.toContain('Conversations  40')
    expect(shown).toContain('type to search')
  })

  test('before anything is read it says so, and draws', () => {
    const { ui } = settle(START, { ...EMPTY_MODEL }, SIZE)
    expect(screen(ui, EMPTY_MODEL)).toContain('Reading what your instances hold…')
  })

  test('the arrows move, Right opens a node and asks for what is under it', () => {
    // Attached, its one item, home and its four kinds, then work.
    const at = type(START, MODEL, ['down', 'down', 'down', 'down', 'down', 'down', 'down', 'right'])
    expect(screen(at.ui, MODEL)).toContain('❯ ▾ work')
    const inside = type(at.ui, MODEL, ['down', 'down', 'down', 'right'])
    expect(screen(inside.ui, MODEL)).toContain('❯   ▾ Conversations  40')
    expect(screen(inside.ui, MODEL)).toContain('Reading…')
    expect(inside.requests).toEqual([
      {
        type: 'children',
        node: 'k:work/transcript',
        instance: 'work',
        kind: 'transcript',
        folder: '',
        from: 0,
      },
    ])
  })

  test('folders and files show under an open node, and a file opens in the reader', () => {
    const model: Model = {
      ...MODEL,
      listings: {
        'k:work/transcript': {
          folders: [{ path: ':recent', label: 'Recent, from every project', count: 20 }],
          items: [],
          total: 0,
        },
        'f:work/transcript/:recent': { folders: [], items: [CONVERSATION], total: 30 },
      },
    }
    const open: Ui = {
      ...START,
      started: true,
      open: ['i:work', 'k:work/transcript', 'f:work/transcript/:recent'],
      cursor: 'f:work/transcript/:recent',
    }
    const shown = screen(settle(open, model, SIZE).ui, model)
    expect(shown).toContain('❯     ▾ Recent, from every project  20')
    expect(shown).toContain('3f2a91c4 Nightly import job fails  1.0 KB · 2026-11-20')
    expect(shown).toContain('… 29 more  Enter shows the next ones. Typing searches all of them.')

    // Right opens a file as it opens a node: it shows what is inside.
    const read = type(open, model, ['down', 'right'])
    expect(read.ui.reader?.id).toBe(CONVERSATION.id)
    expect(read.requests).toEqual([{ type: 'read', id: CONVERSATION.id, from: 0, find: '' }])
    // Enter asks what to do with it, and reading is the first answer.
    const asked = type(open, model, ['down', 'return'])
    expect(asked.ui.reader).toBeNull()
    expect(screen(asked.ui, model)).toContain('❯ Read it')
    expect(type(asked.ui, model, ['return']).requests).toEqual(read.requests)
    // Enter on the row for more asks for the next ones.
    const more = type(open, model, ['down', 'down', 'return'])
    expect(more.requests).toEqual([
      {
        type: 'children',
        node: 'f:work/transcript/:recent',
        instance: 'work',
        kind: 'transcript',
        folder: ':recent',
        from: 1,
      },
    ])
  })

  test('Left closes a node and everything under it, or goes to the node above', () => {
    const open: Ui = {
      ...START,
      started: true,
      open: ['i:work', 'k:work/transcript', 'f:work/transcript/p'],
      cursor: 'k:work/transcript',
    }
    const closed = type(open, MODEL, ['left'])
    expect(closed.ui.open).toEqual(['i:work'])
    expect(closed.requests).toEqual([{ type: 'forget', node: 'k:work/transcript' }])
    // On a closed node, Left goes up.
    expect(type(closed.ui, MODEL, ['left']).ui.cursor).toBe('i:work')
    expect(isUnder('f:work/transcript/p', 'i:work')).toBe(true)
    expect(isUnder('k:other/memory', 'i:work')).toBe(false)
  })

  test('a kind with nothing says so, and says why no skills are listed', () => {
    const open: Ui = { ...START, started: true, open: ['i:home', 'k:home/skill', 'k:home/memory'] }
    const shown = screen(settle(open, MODEL, SIZE).ui, MODEL)
    expect(shown).toContain('None of its own. Skills that come from plugins are not listed.')
    expect(shown).toContain('Nothing here.')
  })

  test('a click moves the cursor to a row, and a second click is Enter on it', () => {
    const start = settle(START, MODEL, SIZE).ui
    // Three rows of chrome, then: Attached, its item, home.
    const moved = click(start, MODEL, 3 + 1, SIZE)
    expect(moved.ui.cursor).toBe(`a:${SKILL.id}@g:attached`)
    expect(click(moved.ui, MODEL, 3 + 1, SIZE).ui.menu?.id).toBe(SKILL.id)
  })
})

describe('searching by typing', () => {
  test('any letter starts a search over everything, and a space is part of it while typing', () => {
    const typed = type(START, MODEL, ['i', 'm', 'p', 'space', 'j'])
    expect(typed.ui.query).toBe('imp j')
    expect(typed.requests.at(-1)).toEqual({ type: 'search', query: 'imp j' })
    const shown = screen(typed.ui, MODEL)
    expect(shown).toContain('Search  imp j▌')
    expect(shown).toContain('Searching…')
  })

  test('while nothing can be chosen the state rests: settling again changes nothing', () => {
    // A host that kept getting a new state here would redraw without end.
    const typed = type(START, MODEL, ['x'])
    const again = settle(typed.ui, MODEL, SIZE)
    expect(again.ui).toBe(typed.ui)
  })

  test('results come by instance and kind, with the words around a match in the content', () => {
    const found = {
      ...CONVERSATION,
      label: `3f2a91c4 ${'a long name '.repeat(8)}`,
      match: '…the importer skips empty files now…',
    }
    const model: Model = {
      ...MODEL,
      results: {
        query: 'importer',
        busy: false,
        note: '',
        groups: [{ instance: 'work', kind: 'transcript', items: [found], more: true }],
      },
    }
    const ui = settle({ ...START, started: true, query: 'importer' }, model, SIZE).ui
    const shown = screen(ui, model)
    expect(shown).toContain('work › Conversations  the first matches')
    // The name is cut short so the words around the match stay on the row.
    expect(shown).toContain('“…the importer skips empty files now…”')
    expect(ui.cursor).toBe(`a:${found.id}@h:work/transcript`)
    // Reading it looks for the same words inside, by Right or from the actions.
    const read = type(ui, model, ['right'])
    expect(read.requests).toEqual([{ type: 'read', id: found.id, from: 0, find: 'importer' }])
    expect(type(ui, model, ['return', 'return']).requests).toEqual(read.requests)
    // A space is text here, also after the cursor has moved: it never opens anything.
    const spaced = type(ui, model, ['down', 'space'])
    expect(spaced.ui.query).toBe('importer ')
    expect(spaced.ui.menu).toBeNull()
  })

  test('nothing found says so, Backspace edits, and Left leaves the search', () => {
    const model: Model = { ...MODEL, results: { query: 'zzz', groups: [], busy: false, note: '' } }
    const ui = settle({ ...START, started: true, query: 'zzz' }, model, SIZE).ui
    expect(screen(ui, model)).toContain('Nothing matches “zzz”.')
    expect(type(ui, model, ['backspace']).ui.query).toBe('zz')
    const left = type(ui, model, ['left'])
    expect(left.ui.query).toBe('')
    expect(screen(left.ui, model)).toContain('Attached to this session')
  })
})

describe('the reader', () => {
  const lines = [
    '# Conversation 3f2a91c4',
    '',
    '## 2026-11-20 09:00 user',
    'Why does the importer fail?',
    '## 2026-11-20 09:01 assistant',
    'The Importer reads the header row first.',
    ...Array.from({ length: 60 }, (_, n) => `line ${n}`),
  ]
  const reading = {
    id: CONVERSATION.id,
    title: CONVERSATION.label,
    meta: 'work · conversations',
    from: 0,
    lines,
    total: lines.length,
    find: '',
    matches: [],
  }
  const open: Ui = {
    ...START,
    started: true,
    reader: { id: CONVERSATION.id, top: 0, find: '', hit: -1 },
  }

  test('shows the file with its speakers, and scrolls', () => {
    const model = { ...MODEL, reading }
    const shown = screen(open, model)
    expect(shown).toContain('3f2a91c4 Nightly import job fails  work · conversations')
    expect(shown).toContain('Type to find in this file')
    expect(shown).toContain('Why does the importer fail?')
    expect(shown).toContain(`line 1 of ${lines.length}`)
    expect(type(open, model, ['down', 'down']).ui.reader?.top).toBe(2)
    expect(type(open, model, ['pagedown']).ui.reader?.top).toBeGreaterThan(8)
    // Before it has arrived it says so.
    expect(screen(open, MODEL)).toContain('Opening…')
  })

  test('typing finds in the file: it jumps to the first match, and Enter goes to the next', () => {
    const typed = type(open, { ...MODEL, reading }, ['i', 'm', 'p'])
    expect(typed.ui.reader?.find).toBe('imp')
    expect(typed.requests.at(-1)).toEqual({
      type: 'read',
      id: CONVERSATION.id,
      from: 0,
      find: 'imp',
    })
    // The answer names the lines that hold it, whatever their case.
    const found = { ...MODEL, reading: { ...reading, find: 'imp', matches: [3, 5] } }
    const first = settle(typed.ui, found, SIZE).ui
    expect(first.reader).toMatchObject({ hit: 0, top: 1 })
    expect(screen(first, found)).toContain('match 1 of 2')
    const next = type(first, found, ['return'])
    expect(next.ui.reader).toMatchObject({ hit: 1, top: 3 })
    // And around again.
    expect(type(next.ui, found, ['return']).ui.reader?.hit).toBe(0)
  })

  test('scrolling past the lines at hand asks for the lines there', () => {
    const part = { ...reading, lines: lines.slice(0, 20), total: 5000 }
    const far = type(open, { ...MODEL, reading: part }, ['end'])
    expect(far.requests.at(-1)).toMatchObject({ type: 'read', id: CONVERSATION.id })
    expect((far.requests.at(-1) as { from: number }).from).toBeGreaterThan(4000)
  })

  test('Left goes back to the tree', () => {
    const back = type(open, { ...MODEL, reading }, ['left'])
    expect(back.ui.reader).toBeNull()
    expect(back.requests).toEqual([{ type: 'unread' }])
  })
})

describe('the actions menu', () => {
  const listed: Model = {
    ...MODEL,
    listings: { 'k:work/transcript': { folders: [], items: [CONVERSATION], total: 1 } },
  }
  const on: Ui = {
    ...START,
    started: true,
    open: ['i:work', 'k:work/transcript'],
    cursor: `a:${CONVERSATION.id}@k:work/transcript`,
  }

  test('Enter lists what can be done with a file, by what it is and where the library runs', () => {
    const menu = type(on, listed, ['return'])
    const shown = screen(menu.ui, listed)
    expect(shown).toContain('❯ Read it')
    expect(shown).toContain('Attach to this session')
    expect(shown).toContain('Pin: attach it in every session')
    expect(shown).toContain('Summarize: write a summary to attach in its place')
    expect(shown).toContain('Archive a copy')
    // The launcher has no session to attach to.
    const inLauncher = { ...listed, surface: 'screen' as const }
    expect(screen(menu.ui, inLauncher)).not.toContain('Attach to this session')
    expect(screen(menu.ui, inLauncher)).toContain('Pin: attach it in every session')
    // Space opens nothing: it is text for a search, and Enter is the key for this list.
    expect(type(on, listed, ['space']).ui.menu).toBeNull()
  })

  test('where a session can be started, a conversation has "New session with this attached", right after reading', () => {
    // The launcher's first screen says so. A session never does: it attaches to itself.
    const menu = type(on, listed, ['return'])
    expect(screen(menu.ui, listed)).not.toContain('New session with this attached')
    const atHome = { ...listed, surface: 'screen' as const, start: true, resume: true }
    const shown = screen(menu.ui, atHome)
    expect(shown.indexOf('Read it')).toBeLessThan(shown.indexOf('New session with this attached'))
    expect(shown.indexOf('New session with this attached')).toBeLessThan(
      shown.indexOf('Pin: attach it in every session'),
    )
    // Choosing it asks nothing here. It hands the conversation to whoever opened the library.
    const chosen = type(menu.ui, atHome, ['down', 'return'])
    expect(chosen.ui.menu).toBeNull()
    expect(chosen.requests).toEqual([
      { type: 'act', action: 'start', id: CONVERSATION.id, useFor: '' },
    ])
    // A memory file or a skill has no such row: the move is about a conversation.
    const skills: Model = {
      ...atHome,
      listings: { 'k:work/skill': { folders: [], items: [SKILL], total: 1 } },
    }
    const onSkill: Ui = {
      ...START,
      started: true,
      open: ['i:work', 'k:work/skill'],
      cursor: `a:${SKILL.id}@k:work/skill`,
    }
    expect(screen(type(onSkill, skills, ['return']).ui, skills)).not.toContain(
      'New session with this attached',
    )
  })

  test('in a file that is open, Enter lists the same without Read, unless words are looked for', () => {
    const reading: Ui = { ...on, reader: { id: CONVERSATION.id, top: 0, find: '', hit: -1 } }
    const menu = type(reading, listed, ['return'])
    const shown = screen(menu.ui, listed)
    expect(shown).not.toContain('Read it')
    expect(shown).toContain('❯ Attach to this session')
    // With words looked for, Enter goes to the next match, and the keys line says which it is.
    const finding: Ui = { ...on, reader: { id: CONVERSATION.id, top: 0, find: 'imp', hit: 0 } }
    expect(type(finding, listed, ['return']).ui.menu).toBeNull()
    expect(screen(reading, listed)).toContain('Enter actions')
    expect(screen(finding, listed)).toContain('Enter next match')
  })

  test('opened to pin, Enter pins at once, asks only for the words, and unpins what is pinned', () => {
    const pinning: Model = { ...listed, surface: 'screen', pinning: true }
    expect(screen(on, pinning)).toContain('Metaclaude library · pin an item')
    expect(screen(on, pinning)).toContain('Enter pin or unpin')
    // A conversation is pinned with a few words on what to use it for.
    const asked = type(on, pinning, ['return'])
    expect(screen(asked.ui, pinning)).toContain('Use for: ▌')
    expect(type(asked.ui, pinning, ['f', 'i', 'x', 'return']).requests).toEqual([
      { type: 'act', action: 'pin', id: CONVERSATION.id, useFor: 'fix' },
    ])
    // A skill needs no words, and one that is pinned is unpinned.
    const loose = item('skill', 'deploy-check')
    const skills: Model = {
      ...pinning,
      listings: { 'k:work/skill': { folders: [], items: [loose], total: 1 } },
    }
    const onLoose: Ui = {
      ...on,
      open: ['i:work', 'k:work/skill'],
      cursor: `a:${loose.id}@k:work/skill`,
    }
    expect(type(onLoose, skills, ['return']).requests).toEqual([
      { type: 'act', action: 'pin', id: loose.id, useFor: '' },
    ])
    const onPinned: Ui = { ...START, started: true, cursor: `a:${SKILL.id}@g:attached` }
    expect(type(onPinned, pinning, ['return']).requests).toEqual([
      { type: 'act', action: 'unpin', id: SKILL.id, useFor: '' },
    ])
    // Right still reads.
    expect(type(on, pinning, ['right']).ui.reader?.id).toBe(CONVERSATION.id)
  })

  test('Esc leaves the list, and the words too once some are typed', () => {
    const typed = type(on, listed, ['return', 'down', 'return', 'a', 'b'])
    expect(typed.ui.menu?.text).toBe('ab')
    // Left is a key of the text there, so it does not cancel.
    expect(type(typed.ui, listed, ['left']).ui.menu).not.toBeNull()
    expect(type(typed.ui, listed, ['escape']).ui.menu).toBeNull()
    expect(type(on, listed, ['return', 'escape']).ui.menu).toBeNull()
  })

  test('attaching a conversation asks what to use it for, and Enter does it', () => {
    const asked = type(on, listed, [
      'return',
      'down',
      'return',
      't',
      'h',
      'e',
      'space',
      'f',
      'i',
      'x',
    ])
    expect(screen(asked.ui, listed)).toContain('Use for: the fix▌')
    const done = type(asked.ui, listed, ['return'])
    expect(done.requests).toEqual([
      { type: 'act', action: 'attach', id: CONVERSATION.id, useFor: 'the fix' },
    ])
    expect(done.ui.menu).toBeNull()
  })

  test('a pinned skill offers to unpin, without asking anything, and Left cancels', () => {
    const model: Model = { ...MODEL }
    const onSkill: Ui = { ...START, started: true, cursor: `a:${SKILL.id}@g:attached` }
    const menu = type(onSkill, model, ['return', 'down'])
    expect(screen(menu.ui, model)).toContain('❯ Unpin: stop attaching it in every session')
    expect(type(menu.ui, model, ['return']).requests).toEqual([
      { type: 'act', action: 'unpin', id: SKILL.id, useFor: '' },
    ])
    expect(type(menu.ui, model, ['left']).ui.menu).toBeNull()
  })
})

describe('the line of keys', () => {
  test('is the last line, with each key in the accent color and what it does in plain text', () => {
    const ui = settle(START, MODEL, SIZE).ui
    const last = draw(ui, MODEL, SIZE).at(-1) ?? []
    expect(last.map((span) => span.text).join('')).toBe(
      ' ↑↓ move · Enter close · ← back · type to search · Esc close',
    )
    // On a file the keys are the ones for a file.
    const onFile = { ...ui, cursor: `a:${SKILL.id}@g:attached` }
    expect(text(draw(onFile, MODEL, SIZE)).at(-1)).toBe(
      ' ↑↓ move · Enter actions · → read · ← back · type to search · Esc close',
    )
    const enter = last.find((span) => span.text === 'Enter')
    expect(enter).toMatchObject({ bold: true, color: '#d77757' })
    const does = last.find((span) => span.text === ' close')
    expect(does?.dim).toBeUndefined()
    expect(does?.color).toBeUndefined()
    // Only the dots between them are dim.
    expect(last.filter((span) => span.dim).map((span) => span.text)).toEqual(Array(4).fill(' · '))
  })

  test('fits in 80 columns in every state', () => {
    const narrow = { columns: 80, rows: 24 }
    const states: [Ui, Model][] = [
      [settle(START, MODEL, narrow).ui, MODEL],
      [
        { ...START, started: true, query: 'importer' },
        { ...MODEL, surface: 'screen', pinning: true },
      ],
      [{ ...START, started: true, reader: { id: SKILL.id, top: 0, find: 'x', hit: 0 } }, MODEL],
      [{ ...START, started: true, menu: { id: SKILL.id, at: 0, ask: null, text: '' } }, MODEL],
    ]
    for (const [ui, model] of states) {
      const last = text(draw(ui, model, narrow)).at(-1) ?? ''
      expect(last).not.toContain('…')
      expect(last).toContain('Esc')
    }
  })
})

describe('what a host gets', () => {
  test('exactly as many lines as there is room, none wider than the room', () => {
    for (const size of [SIZE, { columns: 40, rows: 12 }, { columns: 200, rows: 50 }]) {
      const lines = text(draw(settle(START, MODEL, size).ui, MODEL, size))
      expect(lines).toHaveLength(size.rows)
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(size.columns)
    }
  })

  test('after something was attached every row that shows it says so', () => {
    const model: Model = {
      ...MODEL,
      listings: { 'k:work/transcript': { folders: [], items: [CONVERSATION], total: 1 } },
    }
    const after = withAttached(model, [{ ...CONVERSATION, attached: true, useFor: 'the fix' }])
    expect(after.listings['k:work/transcript']?.items[0]).toMatchObject({
      attached: true,
      pinned: false,
      useFor: 'the fix',
    })
    expect(withoutNode(after, 'i:work').listings).toEqual({})
  })
})

describe('the words', () => {
  test('nothing these tests drew, in a session or in the launcher, holds a word that docs/design/spec.md rules out', () => {
    // This test is the last one, so it sees every screen the tests above drew.
    expect(DRAWN.size).toBeGreaterThan(5)
    const found = [...DRAWN].flatMap((shown) =>
      ruledOut(shown).map((word) => `"${word}" in:\n${shown}`),
    )
    expect(found).toEqual([])
  })

  test('an item is shown as people write it, at the foot of the screen', () => {
    const listed: Model = {
      ...MODEL,
      listings: { 'k:work/transcript': { folders: [], items: [CONVERSATION], total: 1 } },
    }
    const on: Ui = {
      ...START,
      started: true,
      open: ['i:work', 'k:work/transcript'],
      cursor: `a:${CONVERSATION.id}@k:work/transcript`,
    }
    const shown = screen(on, listed)
    expect(shown).toContain('work/conversation/3f2a91c4')
    expect(shown).not.toContain('work/transcript/')
  })

  test('the header names the library, with the instance when it is drawn in a session', () => {
    expect(screen(START, MODEL).split('\n')[0]).toStartWith(' Metaclaude library · home ')
    const launcher = screen(START, { ...MODEL, surface: 'screen' }).split('\n')[0] as string
    expect(launcher).toStartWith(' Metaclaude library ')
    expect(launcher).not.toContain('·')
  })
})
