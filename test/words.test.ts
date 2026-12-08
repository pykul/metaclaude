// A guard for the words. docs/design/spec.md has a section "Words": each word that a
// person should read, and the words it takes the place of. The usage texts
// are checked here. The screens are checked where they are drawn: at the end
// of `screen.test.tsx` and of `browser.test.ts`, over every frame those tests
// looked at. The list of words is in one place, `helpers/words.ts`.

import { describe, expect, test } from 'bun:test'
import { LIBRARY_USAGE } from '../src/assets/command.ts'
import { USAGE } from '../src/cli.ts'
import { INSTANCES_USAGE } from '../src/instances/command.ts'
import { TAGLINE } from '../src/names.ts'
import { SESSIONS_USAGE } from '../src/sessions/command.ts'
import { UNINSTALL_USAGE } from '../src/uninstall.ts'
import { RULED_OUT, ruledOut } from './helpers/words.ts'

describe('the words a person reads', () => {
  test('finding them: whole words, in any case, with their plain endings', () => {
    expect(ruledOut('The Console lists assets, a transcript and the pane.')).toEqual([
      'Console',
      'assets',
      'transcript',
      'pane',
    ])
    expect(ruledOut('It was compacted in the browser.')).toEqual(['compacted', 'browser'])
    // Part of another word is not the word.
    expect(ruledOut('A compactor on a windowpane, and consoles of asset-like panels')).toEqual([
      'consoles',
      'asset',
    ])
    expect(ruledOut('The library holds items: conversations and summaries.')).toEqual([])
    // A phrase is found like a word. "Conversation" by itself is the word to use.
    expect(ruledOut('Past conversations, and a past conversation.')).toEqual([
      'Past conversations',
      'past conversation',
    ])
  })

  test('no usage text holds a word that is ruled out', () => {
    const texts = { USAGE, INSTANCES_USAGE, SESSIONS_USAGE, LIBRARY_USAGE, UNINSTALL_USAGE }
    for (const [name, text] of Object.entries(texts)) {
      expect(ruledOut(text).map((word) => `${word} in ${name}`)).toEqual([])
    }
    expect(ruledOut(TAGLINE)).toEqual([])
  })

  test('the list is the last column of the table in docs/design/spec.md', async () => {
    const spec = await Bun.file(new URL('../docs/design/spec.md', import.meta.url)).text()
    const words = spec.slice(spec.indexOf('\n## Words'))
    const table = words.slice(0, words.indexOf('\n## ', 5))
    // Each is there in quotes, as a phrase not to say: "asset", "the browser", "the pane".
    for (const word of RULED_OUT) expect(table).toMatch(new RegExp(`"(the )?${word}s?"`))
  })
})
