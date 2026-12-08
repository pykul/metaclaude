// A guard for how the repository is written: no committed document, no
// comment and no test name uses a phrase of `test/helpers/phrases.ts`.
//
// What is read:
// - every Markdown file, whole
// - the comments of every TypeScript and JavaScript file, and of every script
//   that Bun runs
// - the comments of shell scripts, workflows and other files whose comments
//   start with `#`
// - the names of tests: the first string of test(…), describe(…) and it(…)
//
// What is not read: strings in code, which are what a screen shows, what the
// model is told or made-up data, and the fixtures, which are recorded data.

import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { commentRanges, commentsOf, hashComments, withoutComments } from './helpers/comments.ts'
import { CONVERSATION_PHRASES, phrasesIn } from './helpers/phrases.ts'

const ROOT = resolve(import.meta.dir, '..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')
/** Every committed file, as git lists them, that is there. The recorded fixtures are data and are left out. */
const committed = Bun.spawnSync(['git', 'ls-files'], { cwd: ROOT })
  .stdout.toString()
  .split('\n')
  .filter(
    (file) =>
      file !== '' && !file.startsWith('test/fixtures/instance-') && existsSync(join(ROOT, file)),
  )

const firstLine = (file: string) => read(file).split('\n')[0] ?? ''
const isDocument = (file: string) => file.endsWith('.md')
const isCode = (file: string) =>
  /\.(ts|tsx|mjs|js)$/.test(file) || (!file.includes('.') && /^#!.*\bbun\b/.test(firstLine(file)))
const isHashed = (file: string) =>
  /\.(sh|yml|yaml|toml)$/.test(file) ||
  file.endsWith('.gitignore') ||
  (!file.includes('.') && /^#!.*\bsh\b/.test(firstLine(file)))

/** The names of the tests in a file: the first string of test(…), describe(…) and it(…). */
function testNames(source: string): string[] {
  const call =
    /\b(?:test|describe|it)(?:\.[A-Za-z]+|\((?:[^()]|\([^()]*\))*\))*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g
  return [...withoutComments(source).matchAll(call)].map((match) => match[2] as string)
}

/** What a file says to a reader of the repository, apart from its code. */
function written(file: string): string[] {
  if (isDocument(file)) return [read(file)]
  if (isCode(file)) {
    const source = read(file)
    return [...commentsOf(source), ...(/(^|\/)tests?\//.test(file) ? testNames(source) : [])]
  }
  if (isHashed(file)) return hashComments(read(file))
  return []
}

describe('how the repository is written', () => {
  test('no document, comment or test name uses a phrase of the list', () => {
    const found = committed.flatMap((file) =>
      [...new Set(written(file).flatMap(phrasesIn))].map((phrase) => `"${phrase}" in ${file}`),
    )
    expect(found).toEqual([])
  })

  test('the guard reads the documents, the comments and the test names', () => {
    const kinds = {
      documents: committed.filter(isDocument).length,
      code: committed.filter(isCode).length,
      hashed: committed.filter(isHashed).length,
    }
    expect(kinds.documents).toBeGreaterThan(10)
    expect(kinds.code).toBeGreaterThan(100)
    expect(kinds.hashed).toBeGreaterThan(3)
    // It reads itself too: this file and the list are code, and only their strings hold the phrases.
    expect(committed).toContain('test/helpers/phrases.ts')
    expect(written('test/helpers/phrases.ts').flatMap(phrasesIn)).toEqual([])
    // A script that Bun runs and one that the shell runs, neither with an ending to its name.
    expect(isCode('test/stub/claude')).toBe(true)
    expect(isHashed('scripts/release-check')).toBe(true)
  })

  test('a phrase is found in any letter case, across a line break and in the plural, as whole words', () => {
    expect(phrasesIn('Asked for on 6 December: the row under the prompt.')).toEqual([
      'asked for on',
    ])
    expect(phrasesIn('It was part of the build\nplan, at the Kickoff.')).toEqual([
      'kickoff',
      'build plan',
    ])
    expect(phrasesIn('The milestones were gates (proposal).')).toEqual(['milestone', '(proposal)'])
    expect(phrasesIn('The row is one line, because a second line pushes the prompt up.')).toEqual(
      [],
    )
    // A phrase is not found inside a longer word.
    expect(
      phrasesIn('Claude Code is asked once, and the ownership of the folder is checked.'),
    ).toEqual([])
    expect(CONVERSATION_PHRASES.length).toBeGreaterThan(10)
    for (const phrase of CONVERSATION_PHRASES) expect(phrase).toBe(phrase.toLowerCase())
  })

  test('a comment is told from a string, a template and a regular expression', () => {
    const source = [
      "const said = 'we decided // not a comment' // the first comment",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the line is source text for the scanner, with a template in it
      'const made = `${said /* the second */} at the kickoff, said "${1 + 1}"`',
      'const found = /\\/\\/ [a-z]+/.test(said) /* the third */',
      '/**',
      ' * The fourth, over three lines.',
      ' */',
      'const half = made.length / 2 // the fifth',
    ].join('\n')
    expect(commentsOf(source)).toEqual([
      '// the first comment',
      '/* the second */',
      '/* the third */',
      '/**\n * The fourth, over three lines.\n */',
      '// the fifth',
    ])
    // The phrases in the strings are not in what the guard reads.
    expect(commentsOf(source).flatMap(phrasesIn)).toEqual([])
    expect(withoutComments(source)).toContain("'we decided // not a comment'")
    expect(commentRanges('const x = 1')).toEqual([])
  })

  test('in every source file, what is taken for a comment is one: the code reads the same without it', () => {
    const transpilers = {
      ts: new Bun.Transpiler({ loader: 'ts' }),
      tsx: new Bun.Transpiler({ loader: 'tsx' }),
      js: new Bun.Transpiler({ loader: 'js' }),
    }
    const wrong = committed.filter(isCode).filter((file) => {
      const source = read(file).replace(/^#!.*\n/, '')
      const loader = file.endsWith('.tsx') ? 'tsx' : /\.(mjs|js)$/.test(file) ? 'js' : 'ts'
      return (
        transpilers[loader].transformSync(source) !==
        transpilers[loader].transformSync(withoutComments(source))
      )
    })
    expect(wrong).toEqual([])
  })

  test('a comment that starts with # is read, and the line that names the interpreter is not', () => {
    const script = '#!/bin/sh\n# Says hello.\necho "hello # not a comment"\nexit 0 # done\n'
    expect(hashComments(script)).toEqual(['Says hello.', 'done'])
  })

  test('the names of tests are read, also after each(…) and over a line break', () => {
    const source = [
      "describe('a group', () => {",
      "  test('one name', () => {})",
      '  test.each([1, 2])(',
      "    'a name with %d',",
      '    () => {},',
      '  )',
      '  // test("in a comment", () => {})',
      '})',
    ].join('\n')
    expect(testNames(source)).toEqual(['a group', 'one name', 'a name with %d'])
  })
})
