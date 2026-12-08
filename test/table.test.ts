import { describe, expect, test } from 'bun:test'
import { folderKey, isInside } from '../src/paths.ts'
import { clip, clipStart, formatTable, printable, timeAgo } from '../src/table.ts'

describe('printable', () => {
  test('replaces control characters and keeps ordinary text', () => {
    expect(printable('plain text, ünïcödé, 日本語, emoji 🎉')).toBe(
      'plain text, ünïcödé, 日本語, emoji 🎉',
    )
    expect(printable('\u001b[2Jcleared')).toBe('?[2Jcleared')
    expect(printable('\u001b]52;c;ZXZpbA==\u0007')).toBe('?]52;c;ZXZpbA==?')
    expect(printable('a\u0000b\u007fc\u009bd')).toBe('a?b?c?d')
    expect(printable('safe‮gnp.exe')).toBe('safe?gnp.exe')
  })

  test('turns line breaks and tabs into spaces, unless line breaks are asked for', () => {
    expect(printable('one\ntwo\r\n\tthree')).toBe('one two   three')
    expect(printable('one\ntwo\u001b[0m', true)).toBe('one\ntwo?[0m')
  })
})

describe('formatTable', () => {
  test('lines up columns and does not pad the last one', () => {
    expect(
      formatTable([
        ['ID', 'NAME'],
        ['3f2a91c4', 'x'],
        ['7c', 'longer name'],
      ]),
    ).toEqual(['ID        NAME', '3f2a91c4  x', '7c        longer name'])
  })

  test('a cell cannot break out of its row or carry a control sequence', () => {
    const lines = formatTable([['a\nfake row', 'b\u001b[31m']])
    expect(lines).toEqual(['a fake row  b?[31m'])
  })

  test('clip cuts with an ellipsis', () => {
    expect(clip('short', 10)).toBe('short')
    expect(clip('exactly ten', 5)).toBe('exac…')
  })
})

describe('isInside', () => {
  test('a folder is inside itself and its children, and nothing else', () => {
    expect(isInside('/a/b', '/a/b')).toBe(true)
    expect(isInside('/a/b/c', '/a/b')).toBe(true)
    expect(isInside('/a', '/a/b')).toBe(false)
    expect(isInside('/a/bc', '/a/b')).toBe(false)
  })

  test('a child whose name starts with two dots is still inside', () => {
    expect(isInside('/a/..x/b', '/a')).toBe(true)
    expect(isInside('/a/../x', '/a')).toBe(false)
  })
})

describe('folderKey', () => {
  test('is stable for a path that does not exist', () => {
    expect(folderKey('/nonexistent-root-folder/x/y')).toBe('/nonexistent-root-folder/x/y')
  })
})

describe('timeAgo', () => {
  const now = Date.parse('2026-12-06T12:00:00Z')
  const minutes = (count: number) => now - count * 60_000

  test('minutes, hours and days, each in a few characters', () => {
    expect(timeAgo(now, now)).toBe('just now')
    expect(timeAgo(minutes(0.9), now)).toBe('just now')
    expect(timeAgo(minutes(1), now)).toBe('1 min ago')
    expect(timeAgo(minutes(59), now)).toBe('59 min ago')
    expect(timeAgo(minutes(60), now)).toBe('1 h ago')
    expect(timeAgo(minutes(23 * 60 + 59), now)).toBe('23 h ago')
    expect(timeAgo(minutes(24 * 60), now)).toBe('1 d ago')
    expect(timeAgo(minutes(30 * 24 * 60), now)).toBe('30 d ago')
  })

  test('after a month it is the date, and a time ahead of the clock is "just now"', () => {
    process.env.TZ = 'UTC'
    expect(timeAgo(Date.parse('2026-10-02T08:00:00Z'), now)).toBe('2026-10-02')
    expect(timeAgo(now + 5000, now)).toBe('just now')
  })
})

describe('clipStart', () => {
  test('keeps the end of a text, which is what tells one folder from another', () => {
    expect(clipStart('~/work/importer', 20)).toBe('~/work/importer')
    expect(clipStart('~/a/long/path/to/the/project', 12)).toBe('…the/project')
    expect(clipStart('~/a/long/path/to/the/project', 12)).toHaveLength(12)
  })
})
