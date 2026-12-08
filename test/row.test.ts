// The row under the prompt is one line. `plugin/hooks/row.ts` chooses its
// words for the width the row has, and these tests hold it at every width:
// the row is never wider than the room it is given.
//
// The mod's own tests, `plugin/tests/`, check that the mod draws these words.
// They run only where Claude Code is installed. These run everywhere.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { attachedLine, type RowOf, rowText, rowWords } from '../plugin/hooks/row.ts'

const ROOT = resolve(import.meta.dir, '..')
const PIN = { label: 'rules/importer-conventions.md' }
const LONG = { label: '3f2a91c4 Nightly import job fails on empty files' }
const SKILL = { label: 'release-notes: Writes release notes' }
const OTHER = { label: '8c1d0b7e Move the importer to streaming reads' }

const row = (attached: RowOf['attached'], more: Partial<RowOf> = {}): RowOf => ({
  instance: 'work',
  incognito: false,
  attached,
  ...more,
})
const at = (of: RowOf, columns: number) => rowText(rowWords(of, columns))

describe('the row under the prompt', () => {
  test('with all the room it names two of what is attached, each in at most 28 characters, and the way in', () => {
    expect(at(row([PIN, LONG]), 200)).toBe(
      'Metaclaude · instance work · 2 attached: rules/importer-conventions.…, 3f2a91c4 Nightly import job… · /mclaude opens the library',
    )
    // A skill is named by its name, without what it does. More than two are counted.
    expect(at(row([SKILL, LONG, OTHER]), 200)).toBe(
      'Metaclaude · instance work · 3 attached: release-notes, 3f2a91c4 Nightly import job… +1 · /mclaude opens the library',
    )
    expect(at(row([]), 200)).toBe(
      'Metaclaude · instance work · nothing attached · /mclaude opens the library',
    )
    expect(at(row([SKILL], { incognito: true }), 200)).toBe(
      'incognito · Metaclaude · instance work · 1 attached: release-notes · /mclaude opens the library',
    )
  })

  test('it takes all the width it is told, and the way in goes first, in two steps', () => {
    const whole =
      'Metaclaude · instance work · 2 attached: rules/importer-conventions.…, 3f2a91c4 Nightly import job…'
    expect(whole).toHaveLength(99)
    // 99 and " · /mclaude opens the library" is 128: at exactly that width, all of it.
    expect(at(row([PIN, LONG]), 128)).toBe(`${whole} · /mclaude opens the library`)
    expect(at(row([PIN, LONG]), 127)).toBe(`${whole} · /mclaude`)
    expect(at(row([PIN, LONG]), 110)).toBe(`${whole} · /mclaude`)
    expect(at(row([PIN, LONG]), 109)).toBe(whole)
    expect(at(row([PIN, LONG]), 99)).toBe(whole)
  })

  test('then what is attached is shortened: the names share the room, then one stands, then the count alone', () => {
    const of = row([PIN, LONG])
    // One column less than the whole row needs, and a name gives one character.
    expect(at(of, 98)).toBe(
      'Metaclaude · instance work · 2 attached: rules/importer-conventions…, 3f2a91c4 Nightly import job…',
    )
    // A window of 90 columns gives the row 86.
    expect(at(of, 86)).toBe(
      'Metaclaude · instance work · 2 attached: rules/importer-conve…, 3f2a91c4 Nightly impo…',
    )
    expect(at(of, 86)).toHaveLength(86)
    // Two names of eight characters each still fit here, and say little enough.
    expect(at(of, 59)).toBe('Metaclaude · instance work · 2 attached: rules/i…, 3f2a91c…')
    // Under that, one name and the number of the others.
    expect(at(of, 58)).toBe('Metaclaude · instance work · 2 attached: rules/importe… +1')
    expect(at(of, 52)).toBe('Metaclaude · instance work · 2 attached: rules/i… +1')
    // And under that, the count alone.
    expect(at(of, 51)).toBe('Metaclaude · instance work · 2 attached')
  })

  test('a short name leaves the room it does not need to a long one', () => {
    expect(at(row([SKILL, LONG]), 77)).toBe(
      'Metaclaude · instance work · 2 attached: release-notes, 3f2a91c4 Nightly imp…',
    )
    expect(at(row([LONG, SKILL]), 77)).toBe(
      'Metaclaude · instance work · 2 attached: 3f2a91c4 Nightly imp…, release-notes',
    )
  })

  test('a name is cut at a letter, not after a space, and never under eight characters', () => {
    expect(attachedLine([LONG], 31)).toBe('1 attached: 3f2a91c4 Nightly i…')
    // Where the cut falls on a space, the three dots stand right after the word before it.
    expect(attachedLine([LONG], 30)).toBe('1 attached: 3f2a91c4 Nightly…')
    expect(attachedLine([LONG], 22)).toBe('1 attached: 3f2a91c4…')
    expect(attachedLine([LONG], 20)).toBe('1 attached: 3f2a91c…')
    expect(attachedLine([LONG], 19)).toBe('1 attached')
    // A name that is short by itself is whole or not there.
    expect(attachedLine([{ label: 'notes' }], 17)).toBe('1 attached: notes')
    expect(attachedLine([{ label: 'notes' }], 16)).toBe('1 attached')
  })

  test('that nothing is attached is left out where there is no room to say it', () => {
    expect(at(row([]), 45)).toBe('Metaclaude · instance work · nothing attached')
    expect(at(row([]), 44)).toBe('Metaclaude · instance work')
    expect(rowWords(row([]), 44)).toEqual({
      incognito: false,
      instance: 'work',
      attached: '',
      hint: '',
    })
  })

  test('at every width, the row is no wider than the room it has', () => {
    const rows = [
      row([]),
      row([SKILL]),
      row([LONG]),
      row([PIN, LONG]),
      row([SKILL, LONG, OTHER]),
      row([PIN, LONG], { incognito: true }),
      row([PIN, LONG], { instance: 'a-long-name-for-an-instance' }),
      row(Array.from({ length: 12 }, () => LONG)),
    ]
    for (const of of rows) {
      // The least the row can be: what it is, the instance, and how many are attached.
      const least = rowText({
        ...rowWords(of, 0),
        attached: of.attached.length ? `${of.attached.length} attached` : '',
      })
      for (let columns = 200; columns >= least.length; columns--) {
        const text = at(of, columns)
        expect({ columns, text, fits: text.length <= columns }).toEqual({
          columns,
          text,
          fits: true,
        })
        // More room never makes the row say less.
        expect(text.length).toBeGreaterThanOrEqual(at(of, columns - 1).length)
      }
      // With less room than that, it says the least it can, and no more.
      expect(at(of, least.length - 1)).toBe(least)
      // With all the room, nothing is shortened and the way in is whole.
      expect(at(of, 200)).toEndWith(' · /mclaude opens the library')
    }
  })

  test('the mod draws these words', () => {
    const mod = readFileSync(join(ROOT, 'plugin/hooks/register.ts'), 'utf8')
    expect(mod).toContain("import { rowWords } from './row'")
    expect(mod).toContain('const { attached, hint } = rowWords(shown, columns)')
    // It gives the row the width its place tells it, all of it.
    expect(mod).toContain('rowOf($.ui.resolve(e), model, e.props.columns)')
    expect(mod).toContain('rowOf($.ui.resolve(e), model, e.props.bodyColumns)')
  })
})
