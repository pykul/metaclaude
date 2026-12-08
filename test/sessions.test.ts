import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Instance } from '../src/instances/config.ts'
import {
  type DescribedSession,
  describeSessions,
  isEarlierCopy,
  sessionTable,
} from '../src/sessions/describe.ts'
import {
  isShortId,
  listAllSessionFiles,
  listSessionFiles,
  matchShortId,
  ownerOfPath,
  shortId,
} from '../src/sessions/index.ts'
import { recentSessions } from '../src/sessions/recent.ts'
import { resolveResume } from '../src/sessions/resolve.ts'
import {
  createSandbox,
  PROJECT_A,
  PROJECT_B,
  runCli,
  type Sandbox,
  SESSION_A,
  SESSION_A_CLEARED,
  SESSION_B,
  SESSION_B_PRINT,
} from './helpers/sandbox.ts'

let box: Sandbox
let a: Instance
let b: Instance
beforeEach(() => {
  box = createSandbox()
  const config = box.configure(
    { name: 'a', configDir: box.instanceA },
    { name: 'b', configDir: box.instanceB },
  )
  a = config.instances[0] as Instance
  b = config.instances[1] as Instance
})
afterEach(() => box.cleanup())

describe('listSessionFiles', () => {
  test('finds the transcripts of an instance by file name', () => {
    const files = listSessionFiles(a)
    expect(files.map((file) => file.sessionId).sort()).toEqual(
      [SESSION_A_CLEARED, SESSION_A].sort(),
    )
    expect(files[0]).toMatchObject({ instance: 'a', project: PROJECT_A })
    expect(files[0]?.path).toEndWith('.jsonl')
  })

  test('ignores session folders, other files and nested transcripts', () => {
    const project = join(box.instanceB, 'projects', PROJECT_B)
    writeFileSync(join(project, 'notes.txt'), 'x')
    writeFileSync(join(project, 'not-a-session-id.jsonl'), '{}')
    mkdirSync(join(project, SESSION_B, 'subagents'), { recursive: true })
    writeFileSync(join(project, SESSION_B, 'subagents', 'agent-1.jsonl'), '{}')
    mkdirSync(join(project, 'memory'), { recursive: true })
    expect(
      listSessionFiles(b)
        .map((file) => file.sessionId)
        .sort(),
    ).toEqual([SESSION_B, SESSION_B_PRINT].sort())
  })

  test('an instance without a projects folder has no sessions', () => {
    const fresh: Instance = {
      name: 'new',
      configDir: join(box.root, 'no-such-folder'),
      env: {},
      passEnv: [],
      defaultFlags: [],
    }
    expect(listSessionFiles(fresh)).toEqual([])
    expect(listAllSessionFiles([a, b, fresh])).toHaveLength(4)
  })
})

describe('short IDs', () => {
  test('a short ID is four or more hexadecimal digits, dashes allowed', () => {
    for (const text of [
      '3f2a',
      '3F2A91C4',
      '3f2a91c4-5b6d',
      SESSION_B,
      SESSION_B.replaceAll('-', ''),
    ]) {
      expect(isShortId(text)).toBe(true)
    }
    for (const text of [
      '3f2',
      'abc',
      'auth-refactor',
      'fix bug',
      '3f2g',
      '----',
      '',
      `${SESSION_B}0`,
    ]) {
      expect(isShortId(text)).toBe(false)
    }
  })

  test('matches from the start of the ID, with or without dashes, in any case', () => {
    const files = listAllSessionFiles([a, b])
    const ids = (prefix: string) => matchShortId(files, prefix).map((file) => file.sessionId)
    expect(ids('3f2a')).toEqual([SESSION_B])
    expect(ids('3F2A91C45B6D')).toEqual([SESSION_B])
    expect(ids('3f2a91c4-5b')).toEqual([SESSION_B])
    expect(ids('91c4')).toEqual([])
    expect(shortId(SESSION_B)).toBe('3f2a91c4')
  })
})

describe('resolveResume', () => {
  test('a short ID finds its session and the instance that owns it', () => {
    const target = resolveResume('3f2a', [a, b])
    expect(target).toMatchObject({ kind: 'session', instance: { name: 'b' } })
    if (target.kind === 'session') expect(target.file.sessionId).toBe(SESSION_B)
    expect(resolveResume('eb42', [a, b])).toMatchObject({
      kind: 'session',
      instance: { name: 'a' },
    })
  })

  test('a full ID works the same way', () => {
    expect(resolveResume(SESSION_A, [a, b])).toMatchObject({
      kind: 'session',
      instance: { name: 'a' },
    })
  })

  test('anything that is not a short ID is a name for Claude Code', () => {
    for (const value of ['auth-refactor', 'fix the bug', 'abc', 'Nightly import']) {
      expect(resolveResume(value, [a, b])).toEqual({ kind: 'name' })
    }
  })

  test('a short ID that matches nothing is a name too', () => {
    expect(resolveResume('dead', [a, b])).toEqual({ kind: 'name' })
    expect(resolveResume('dead', [a, b], a)).toEqual({ kind: 'name' })
  })

  test('several matches are reported, not guessed', () => {
    const project = join(box.instanceA, 'projects', PROJECT_A)
    copyFileSync(
      join(project, `${SESSION_A}.jsonl`),
      join(project, 'eb42ffff-2a01-4d01-b3e3-3f9b546bf079.jsonl'),
    )
    const target = resolveResume('eb42', [a, b])
    expect(target.kind).toBe('ambiguous')
    if (target.kind === 'ambiguous') expect(target.matches).toHaveLength(2)
    expect(resolveResume('eb4266', [a, b]).kind).toBe('session')
  })

  test('with an instance named, the search stays inside it', () => {
    expect(resolveResume('3f2a', [a, b], b)).toMatchObject({
      kind: 'session',
      instance: { name: 'b' },
    })
    const target = resolveResume('3f2a', [a, b], a)
    expect(target.kind).toBe('elsewhere')
    if (target.kind === 'elsewhere') expect(target.matches[0]?.instance).toBe('b')
  })

  test('the same ID in two instances is ambiguous until one is named', () => {
    const copy = join(box.instanceB, 'projects', PROJECT_B, `${SESSION_A}.jsonl`)
    copyFileSync(join(box.instanceA, 'projects', PROJECT_A, `${SESSION_A}.jsonl`), copy)
    expect(resolveResume(SESSION_A, [a, b]).kind).toBe('ambiguous')
    expect(resolveResume(SESSION_A, [a, b], b)).toMatchObject({
      kind: 'session',
      instance: { name: 'b' },
    })
  })

  test('a transcript path belongs to the instance whose folder holds it', () => {
    const path = join(box.instanceB, 'projects', PROJECT_B, `${SESSION_B}.jsonl`)
    expect(resolveResume(path, [a, b])).toMatchObject({ kind: 'path', instance: { name: 'b' } })
    expect(resolveResume('/somewhere/else/x.jsonl', [a, b])).toEqual({ kind: 'name' })
    expect(ownerOfPath([a, b], path)?.name).toBe('b')
    expect(ownerOfPath([a, b], '/somewhere/else')).toBeUndefined()
  })
})

describe('sessionTable', () => {
  test('one row per session: short ID, instance, time, name, folder', async () => {
    process.env.TZ = 'UTC'
    const files = listAllSessionFiles([b]).sort((x, y) => x.sessionId.localeCompare(y.sessionId))
    const lines = sessionTable(await describeSessions(files), { HOME: '/home/user' })
    expect(lines).toEqual([
      'ID        INSTANCE  LAST ACTIVE       NAME                                     FOLDER',
      '3f2a91c4  b         2026-11-20 09:05  Nightly import job fails on empty files  ~/work/proj-b',
      '7c5dcf5d  b         2026-11-28 16:30  Reply with the single word ok.           ~/work/proj-b',
    ])
  })
})

describe('recentSessions', () => {
  const env = { HOME: '/home/user' }

  test('gives the sessions of every instance, newest first, with what a list needs', async () => {
    const files = listAllSessionFiles([a, b])
    const page = await recentSessions(files, 0, 40, box.mclaudeHome, env)
    expect(page.next).toBeNull()
    expect(page.rows.map((row) => row.sessionId)).toEqual(
      files
        .map((file) => file.sessionId)
        .filter((id) => page.rows.some((row) => row.sessionId === id)),
    )
    const importer = page.rows.find((row) => row.sessionId === SESSION_B)
    expect(importer).toEqual({
      sessionId: SESSION_B,
      instance: 'b',
      label: 'Nightly import job fails on empty files',
      folder: '~/work/proj-b',
      // The fixture's folder is not on this machine.
      folderGone: true,
      // What tells two sessions of one name apart.
      branch: 'main',
      size: files.find((file) => file.sessionId === SESSION_B)?.size ?? 0,
      // The time the list is ordered by: when the transcript was last written to.
      lastActive: files.find((file) => file.sessionId === SESSION_B)?.modified ?? 0,
    })
    const times = page.rows.map((row) => row.lastActive)
    expect(times).toEqual([...times].sort((x, y) => y - x))
  })

  test('reads on from where the last page stopped', async () => {
    const files = listAllSessionFiles([a, b])
    const first = await recentSessions(files, 0, 1, box.mclaudeHome, env)
    expect(first.rows).toHaveLength(1)
    expect(first.next).toBe(1)
    const rest = await recentSessions(files, first.next ?? 0, 40, box.mclaudeHome, env)
    expect(rest.next).toBeNull()
    const all = await recentSessions(files, 0, 40, box.mclaudeHome, env)
    expect([...first.rows, ...rest.rows]).toEqual(all.rows)
  })

  test('a session in which nothing was said, and that has no name, is left out', async () => {
    const empty = '11111111-2222-4333-8444-555555555555'
    const folder = join(box.instanceA, 'projects', PROJECT_A)
    writeFileSync(
      join(folder, `${empty}.jsonl`),
      `${JSON.stringify({ type: 'system', subtype: 'local_command', sessionId: empty, cwd: '/home/user/work/proj-a', timestamp: '2026-12-01T10:00:00.000Z', uuid: 'u1' })}\n`,
    )
    const files = listAllSessionFiles([a])
    expect(files.map((file) => file.sessionId)).toContain(empty)
    const page = await recentSessions(files, 0, 40, box.mclaudeHome, env)
    expect(page.rows.map((row) => row.sessionId)).not.toContain(empty)
    // A page is filled from further on, so leaving one out does not end the list early.
    const one = await recentSessions(files, 0, 1, box.mclaudeHome, env)
    expect(one.rows.length).toBeGreaterThanOrEqual(1)
  })
  test('a conversation that went on under another session is listed once, as it is now', async () => {
    // As after /bg or a left arrow: the conversation moves to a new session, which starts
    // with a copy of what was said, and the first transcript is marked with where it went.
    const first = 'aaaaaaaa-0000-4000-8000-000000000001'
    const moved = 'bbbbbbbb-0000-4000-8000-000000000002'
    const folder = join(box.instanceA, 'projects', PROJECT_A)
    const said = (sessionId: string, text: string, at: string, uuid: string) =>
      JSON.stringify({
        type: 'user',
        isSidechain: false,
        message: { role: 'user', content: text },
        timestamp: at,
        cwd: '/home/user/work/proj-a',
        sessionId,
        uuid,
      })
    const title = (sessionId: string) =>
      JSON.stringify({ type: 'custom-title', customTitle: 'Importer retries', sessionId })
    writeFileSync(
      join(folder, `${first}.jsonl`),
      [
        title(first),
        said(first, 'Why does the import retry forever?', '2026-12-06T10:00:00.000Z', 'u-1'),
        JSON.stringify({
          type: 'continued-in',
          timestamp: '2026-12-06T10:05:00.000Z',
          sessionId: first,
          continuedInSessionId: moved,
        }),
        '',
      ].join('\n'),
    )
    writeFileSync(
      join(folder, `${moved}.jsonl`),
      [
        title(moved),
        said(moved, 'Why does the import retry forever?', '2026-12-06T10:00:00.000Z', 'u-1'),
        said(moved, 'And cap it at three.', '2026-12-06T10:06:00.000Z', 'u-2'),
        '',
      ].join('\n'),
    )

    const files = listAllSessionFiles([a])
    const [described] = await describeSessions(files.filter((file) => file.sessionId === first))
    expect(described?.summary?.continuedIn).toBe(moved)
    const ids = new Set(files.map((file) => file.sessionId))
    expect(isEarlierCopy(described as DescribedSession, ids)).toBe(true)

    const named = async () =>
      (await recentSessions(listAllSessionFiles([a]), 0, 40, box.mclaudeHome, env)).rows
        .filter((row) => row.label === 'Importer retries')
        .map((row) => row.sessionId)
    expect(await named()).toEqual([moved])
    // `mclaude sessions` lists it once too.
    const listed = (await runCli(box, ['sessions', 'a'])).stdout
    expect(listed.match(/Importer retries/g)).toHaveLength(1)
    expect(listed).toContain(moved.slice(0, 8))

    // When the session it went on in is gone, the earlier copy is all there is, and it is back.
    rmSync(join(folder, `${moved}.jsonl`))
    expect(await named()).toEqual([first])
  })

  test('a conversation the person went on in after it moved is no copy: both are listed', async () => {
    // Sent to the background once, and then resumed and continued where it was. That
    // one may be the conversation the person is in, so it must not be the one left out.
    const first = 'cccccccc-0000-4000-8000-000000000003'
    const moved = 'dddddddd-0000-4000-8000-000000000004'
    const folder = join(box.instanceA, 'projects', PROJECT_A)
    const said = (sessionId: string, text: string, at: string, uuid: string) =>
      JSON.stringify({
        type: 'user',
        isSidechain: false,
        message: { role: 'user', content: text },
        timestamp: at,
        cwd: '/home/user/work/proj-a',
        sessionId,
        uuid,
      })
    const title = (sessionId: string) =>
      JSON.stringify({ type: 'custom-title', customTitle: 'Importer rewrite', sessionId })
    writeFileSync(
      join(folder, `${first}.jsonl`),
      [
        title(first),
        said(first, 'Plan the importer rewrite.', '2026-12-06T10:00:00.000Z', 'u-1'),
        JSON.stringify({ type: 'continued-in', sessionId: first, continuedInSessionId: moved }),
        // What Claude Code writes after the mark by itself does not count as going on.
        JSON.stringify({ type: 'last-prompt', sessionId: first }),
        said(first, 'And now the retry budget.', '2026-12-07T09:00:00.000Z', 'u-9'),
        '',
      ].join('\n'),
    )
    writeFileSync(
      join(folder, `${moved}.jsonl`),
      [
        title(moved),
        said(moved, 'Plan the importer rewrite.', '2026-12-06T10:00:00.000Z', 'u-1'),
        said(moved, "Check last night's staging run.", '2026-12-07T07:00:00.000Z', 'u-5'),
        '',
      ].join('\n'),
    )
    const files = listAllSessionFiles([a])
    const [described] = await describeSessions(files.filter((file) => file.sessionId === first))
    expect(described?.summary?.continuedIn).toBeUndefined()
    const page = await recentSessions(files, 0, 40, box.mclaudeHome, env)
    expect(
      page.rows
        .filter((row) => row.label === 'Importer rewrite')
        .map((row) => row.sessionId)
        .sort(),
    ).toEqual([first, moved])
    expect((await runCli(box, ['sessions', 'a'])).stdout.match(/Importer rewrite/g)).toHaveLength(2)
  })
})
