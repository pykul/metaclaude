import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UserError } from '../src/errors.ts'
import { runHome, startFolder, wordsOf } from '../src/launch/home.ts'
import { type HomeContext, readChoice, readHomeContext, type ScreenChoice } from '../src/screen.ts'

const SESSION = '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b'

/** A first screen that gives its answers in order, and keeps what it was told each time. */
function scripted(...choices: ScreenChoice[]) {
  const told: HomeContext[] = []
  const screen = async (context: HomeContext): Promise<ScreenChoice> => {
    told.push(context)
    return choices.shift() ?? { kind: 'quit' }
  }
  return { screen, told }
}

/** Launches that end with the given codes, in order, and keeps the words of each. */
function launches(...codes: (number | Error)[]) {
  const started: string[][] = []
  const launch = async (words: string[]): Promise<number> => {
    started.push(words)
    const code = codes.shift() ?? 0
    if (code instanceof Error) throw code
    return code
  }
  return { launch, started }
}

describe('what a choice on the first screen starts', () => {
  test('an instance is the word a person would type after mclaude', () => {
    expect(wordsOf({ kind: 'launch', instance: 'work' })).toEqual(['work'])
  })

  test('a session to resume and an incognito session are flags after it', () => {
    expect(wordsOf({ kind: 'launch', instance: 'work', resume: SESSION })).toEqual([
      'work',
      `--resume=${SESSION}`,
    ])
    // Alone, the flag means the instance's own login. The other kind is named.
    expect(wordsOf({ kind: 'launch', instance: 'work', incognito: 'login' })).toEqual([
      'work',
      '--incognito',
    ])
    expect(wordsOf({ kind: 'launch', instance: 'work', incognito: 'separate' })).toEqual([
      'work',
      '--incognito=separate',
    ])
  })
})

describe('a new session with a conversation attached, from the screen', () => {
  const CONVERSATION = `work/transcript/${SESSION}`

  test('is the words a person would type: the instance, then --attach with the conversation', () => {
    expect(wordsOf({ kind: 'launch', instance: 'personal', attach: CONVERSATION })).toEqual([
      'personal',
      '--attach',
      CONVERSATION,
    ])
  })

  test('starts in the folder the screen named, and every other launch where mclaude was typed', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mclaude-start-'))
    try {
      const { screen } = scripted(
        { kind: 'launch', instance: 'personal', attach: CONVERSATION, folder },
        { kind: 'launch', instance: 'personal' },
        { kind: 'quit' },
      )
      const seen: { words: string[]; folder: string | undefined }[] = []
      await runHome(screen, async (words, where) => {
        seen.push({ words, folder: where })
        return 0
      })
      expect(seen).toEqual([
        { words: ['personal', '--attach', CONVERSATION], folder },
        { words: ['personal'], folder: undefined },
      ])
      // The folder is used when it is there. One that is gone, or is a file, is not.
      expect(startFolder(folder, '/typed/in')).toBe(folder)
      expect(startFolder(undefined, '/typed/in')).toBe('/typed/in')
      expect(startFolder(join(folder, 'gone'), '/typed/in')).toBe('/typed/in')
      writeFileSync(join(folder, 'a-file'), '')
      expect(startFolder(join(folder, 'a-file'), '/typed/in')).toBe('/typed/in')
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('what the screen wrote is taken only in the shape of a conversation and of a full path', () => {
    const launch = { kind: 'launch', instance: 'personal' }
    expect(readChoice({ ...launch, attach: CONVERSATION, folder: '/home/user/work' })).toEqual({
      kind: 'launch',
      instance: 'personal',
      attach: CONVERSATION,
      folder: '/home/user/work',
    })
    // The word people read for the kind is taken too.
    expect(readChoice({ ...launch, attach: `work/conversation/${SESSION}` })).toEqual({
      kind: 'launch',
      instance: 'personal',
      attach: `work/conversation/${SESSION}`,
    })
    // Nothing that could be read as a flag, as another kind of item or as part of an ID.
    for (const attach of [
      '--dangerously-skip-permissions',
      `-x/transcript/${SESSION}`,
      'work/transcript/3f2a',
      `work/skill/${SESSION}`,
      `work/transcript/${SESSION} --model`,
      `work/transcript/${SESSION}/more`,
      12,
    ]) {
      expect(readChoice({ ...launch, attach })).toEqual({ kind: 'launch', instance: 'personal' })
    }
    // A folder is a full path with nothing in it that a terminal would act on.
    for (const folder of [
      'work',
      '../work',
      '',
      '/home/user/\u001b[2Jwork',
      '/home/user\nwork',
      7,
    ]) {
      expect(readChoice({ ...launch, folder })).toEqual({ kind: 'launch', instance: 'personal' })
    }
  })
})

describe('home', () => {
  test('Esc on the first screen starts nothing and ends with 0', async () => {
    const { screen, told } = scripted({ kind: 'quit' })
    const { launch, started } = launches()
    expect(await runHome(screen, launch)).toBe(0)
    expect(started).toEqual([])
    expect(told).toEqual([{}])
  })

  test('a session that ends leads back to the screen, which is told whose it was', async () => {
    const { screen, told } = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    const { launch, started } = launches(0)
    expect(await runHome(screen, launch)).toBe(0)
    expect(started).toEqual([['work']])
    expect(told).toEqual([{}, { focus: 'work', ended: true }])
  })

  test('when Claude Code ends with an error, the person reads what it said before the screen comes back', async () => {
    const { screen, told } = scripted(
      { kind: 'launch', instance: 'work', resume: SESSION },
      { kind: 'quit' },
    )
    const { launch } = launches(1)
    // The first screen takes the whole window. Shown at once, it would cover Claude Code's own words.
    const order: string[] = []
    const failed = async (code: number) => {
      order.push(`failed ${code}, with ${told.length} screen shown`)
      return true
    }
    expect(await runHome(screen, launch, failed)).toBe(0)
    expect(order).toEqual(['failed 1, with 1 screen shown'])
    expect(told[1]?.problem).toContain('Claude Code ended with an error (exit code 1)')
  })

  test('leaving at that point ends mclaude with the code Claude Code gave', async () => {
    const { screen, told } = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    const { launch } = launches(3)
    expect(await runHome(screen, launch, async () => false)).toBe(3)
    expect(told).toHaveLength(1)
  })

  test('nobody is stopped after a session that ended well, or one that runs on in the background', async () => {
    let asked = 0
    const failed = async () => {
      asked++
      return true
    }
    const well = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    await runHome(well.screen, launches(0).launch, failed)
    const moved = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    await runHome(moved.screen, async () => ({ code: 1, background: ['7bfb06ed'] }), failed)
    // A refusal of Metaclaude's own is shown on the screen, in its own words.
    const refused = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    await runHome(refused.screen, launches(new UserError('No such instance.')).launch, failed)
    expect(asked).toBe(0)
  })

  test('a session that runs on in the background is not said to have ended', async () => {
    const { screen, told } = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    const started: string[][] = []
    const launch = async (words: string[]) => {
      started.push(words)
      // `claude` came back with 0, and left a session running that Claude Code lists as 7bfb06ed.
      return { code: 0, background: ['7bfb06ed'] }
    }
    expect(await runHome(screen, launch)).toBe(0)
    expect(told).toEqual([{}, { focus: 'work', background: ['7bfb06ed'] }])
    // A launch that left nothing running has ended, whichever way it reports.
    const plain = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    expect(await runHome(plain.screen, async () => ({ code: 0, background: [] }))).toBe(0)
    expect(plain.told).toEqual([{}, { focus: 'work', ended: true }])
  })

  test('what the launcher tells the first screen is read back whole, and only in its own shape', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'mclaude-home-')), 'home.json')
    try {
      writeFileSync(file, JSON.stringify({ focus: 'work', background: ['7bfb06ed'] }))
      expect(readHomeContext(file)).toEqual({ focus: 'work', background: ['7bfb06ed'] })
      // Anything that is not the ID of a background session is left out.
      writeFileSync(
        file,
        JSON.stringify({
          focus: 'work',
          ended: true,
          background: ['7bfb06ed', '../x', 5],
          more: 1,
        }),
      )
      expect(readHomeContext(file)).toEqual({
        focus: 'work',
        ended: true,
        background: ['7bfb06ed'],
      })
      expect(readHomeContext(join(file, 'missing'))).toEqual({})
    } finally {
      rmSync(join(file, '..'), { recursive: true, force: true })
    }
  })

  test('one session after another, each from the screen: new, resumed, incognito', async () => {
    const { screen, told } = scripted(
      { kind: 'launch', instance: 'work' },
      { kind: 'launch', instance: 'work', resume: SESSION },
      { kind: 'launch', instance: 'home', incognito: 'login' },
      { kind: 'quit' },
    )
    const { launch, started } = launches(0, 0, 0)
    expect(await runHome(screen, launch)).toBe(0)
    expect(started).toEqual([['work'], ['work', `--resume=${SESSION}`], ['home', '--incognito']])
    expect(told[2]).toEqual({ focus: 'work', ended: true })
    // An incognito session may be gone by now, and the screen is told which kind it was.
    expect(told.at(-1)).toEqual({ focus: 'home', ended: true, incognito: 'login' })
  })

  test('a launch that is refused says why on the screen, and the screen stays', async () => {
    const { screen, told } = scripted(
      { kind: 'launch', instance: 'work', incognito: 'separate' },
      { kind: 'quit' },
    )
    const { launch } = launches(new UserError('An incognito session of "work" is already running.'))
    expect(await runHome(screen, launch)).toBe(0)
    expect(told[1]).toEqual({
      focus: 'work',
      problem: 'An incognito session of "work" is already running.',
    })
  })

  test('a session that ends with an error is reported, not taken for a normal end', async () => {
    const { screen, told } = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    const { launch } = launches(1)
    expect(await runHome(screen, launch)).toBe(0)
    expect(told[1]).toEqual({
      focus: 'work',
      problem:
        'Claude Code ended with an error (exit code 1). Esc leaves Metaclaude and shows what it said.',
    })
  })

  test('a signal that ends the session ends mclaude too, with its code', async () => {
    const { screen, told } = scripted({ kind: 'launch', instance: 'work' }, { kind: 'quit' })
    const { launch } = launches(143)
    expect(await runHome(screen, launch)).toBe(143)
    // The screen is not shown again: the terminal is going away.
    expect(told).toHaveLength(1)
  })

  test('an error that is no refusal is not swallowed', async () => {
    const { screen } = scripted({ kind: 'launch', instance: 'work' })
    const { launch } = launches(new Error('broken'))
    await expect(runHome(screen, launch)).rejects.toThrow('broken')
  })
})

describe('what a screen wrote', () => {
  test('is an answer only where it has the shape of one', () => {
    expect(readChoice(null)).toEqual({ kind: 'quit' })
    expect(readChoice('launch')).toEqual({ kind: 'quit' })
    expect(readChoice({ kind: 'launch' })).toEqual({ kind: 'quit' })
    expect(readChoice({ kind: 'launch', instance: 7 })).toEqual({ kind: 'quit' })
    expect(readChoice({ kind: 'quit', instance: 'work' })).toEqual({ kind: 'quit' })
    expect(readChoice({ kind: 'launch', instance: 'work', extra: 1 })).toEqual({
      kind: 'launch',
      instance: 'work',
    })
  })

  test('a session to resume must be a full session ID, so it cannot be read as a flag', () => {
    expect(readChoice({ kind: 'launch', instance: 'work', resume: SESSION })).toEqual({
      kind: 'launch',
      instance: 'work',
      resume: SESSION,
    })
    for (const resume of ['3f2a', '--dangerously-skip-permissions', `${SESSION} --model`, 12]) {
      expect(readChoice({ kind: 'launch', instance: 'work', resume })).toEqual({
        kind: 'launch',
        instance: 'work',
      })
    }
  })

  test('incognito is taken only as one of its two kinds', () => {
    for (const incognito of ['login', 'separate'] as const) {
      expect(readChoice({ kind: 'launch', instance: 'work', incognito })).toEqual({
        kind: 'launch',
        instance: 'work',
        incognito,
      })
    }
    for (const incognito of [true, 'yes', '--safe-mode']) {
      expect(readChoice({ kind: 'launch', instance: 'work', incognito })).toEqual({
        kind: 'launch',
        instance: 'work',
      })
    }
  })
})
