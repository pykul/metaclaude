// Finds the comments of a source file, so that a test can read what a comment
// says without reading the code or its strings.
//
// TypeScript and JavaScript are scanned character by character: a string, a
// template and a regular expression are stepped over, and what is left that
// starts with `//` or `/*` is a comment. It is a scanner, not a parser. Two
// things bound what it can get wrong: a quoted string ends at the end of its
// line at the latest, and a test compares every source file of the
// repository, with the comments it found taken out, against the same file as
// Bun's transpiler reads it.

/** A stretch of a source, from `start` up to `end`. */
export type Range = [start: number, end: number]

const WORD = /[A-Za-z0-9_$]/
// After one of these words a slash starts a regular expression, not a division.
const BEFORE_REGEX = new Set([
  'return',
  'typeof',
  'case',
  'in',
  'of',
  'delete',
  'void',
  'throw',
  'new',
  'do',
  'else',
  'yield',
  'await',
])

/** Where the comments of a TypeScript or JavaScript source are. */
export function commentRanges(source: string): Range[] {
  const found: Range[] = []
  const size = source.length
  // For each open `${` of a template: how deep the braces were when it opened.
  const templates: number[] = []
  let depth = 0
  // The last character of code that is not white space, and the word it ends, if it ends one.
  let last = ''
  let word = ''
  let at = 0

  /** Steps over a template from the character after its opening backtick, or after a `}` that closes `${`. */
  const template = (from: number): number => {
    let index = from
    while (index < size) {
      const char = source[index]
      if (char === '\\') index += 2
      else if (char === '`') return index + 1
      else if (char === '$' && source[index + 1] === '{') {
        templates.push(depth)
        depth++
        return index + 2
      } else index++
    }
    return size
  }

  while (at < size) {
    const char = source[at] as string
    const next = source[at + 1]
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', at)
      const stop = end === -1 ? size : end
      found.push([at, stop])
      at = stop
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', at + 2)
      const stop = end === -1 ? size : end + 2
      found.push([at, stop])
      at = stop
    } else if (char === '"' || char === "'") {
      let index = at + 1
      while (index < size && source[index] !== char && source[index] !== '\n')
        index += source[index] === '\\' ? 2 : 1
      at = Math.min(size, index + 1)
      last = char
      word = ''
    } else if (char === '`') {
      at = template(at + 1)
      last = '`'
      word = ''
    } else if (
      char === '/' &&
      (last === '' || !/[A-Za-z0-9_$)\]"'`]/.test(last) || BEFORE_REGEX.has(word))
    ) {
      // A regular expression: up to the slash that is not escaped and not inside [ ].
      let index = at + 1
      let inClass = false
      while (index < size && source[index] !== '\n') {
        const here = source[index]
        if (here === '\\') index++
        else if (here === '[') inClass = true
        else if (here === ']') inClass = false
        else if (here === '/' && !inClass) break
        index++
      }
      at = Math.min(size, index + 1)
      last = '/'
      word = ''
    } else {
      if (char === '{') depth++
      else if (char === '}') {
        depth--
        if (templates.length > 0 && templates[templates.length - 1] === depth) {
          templates.pop()
          at = template(at + 1)
          last = '`'
          word = ''
          continue
        }
      }
      if (!/\s/.test(char)) {
        word = WORD.test(char)
          ? WORD.test(last) && /\S/.test(source[at - 1] ?? ' ')
            ? word + char
            : char
          : ''
        last = char
      }
      at++
    }
  }
  return found
}

/** The comments of a TypeScript or JavaScript source, each as its text. */
export function commentsOf(source: string): string[] {
  return commentRanges(source).map(([start, end]) => source.slice(start, end))
}

/** A source with its comments taken out. */
export function withoutComments(source: string): string {
  let out = ''
  let from = 0
  for (const [start, end] of commentRanges(source)) {
    out += source.slice(from, start)
    from = end
  }
  return out + source.slice(from)
}

/**
 * The comments of a file whose comments start with `#`: a shell script, YAML,
 * TOML, a .gitignore. A comment starts at a `#` that begins a line or follows
 * white space, outside a quoted string, and runs to the end of the line. The
 * first line of a script, which names its interpreter, is not one.
 */
export function hashComments(text: string): string[] {
  return text.split('\n').flatMap((line, index) => {
    if (index === 0 && line.startsWith('#!')) return []
    let quote = ''
    for (let at = 0; at < line.length; at++) {
      const char = line[at] as string
      if (quote) {
        if (char === '\\' && quote === '"') at++
        else if (char === quote) quote = ''
      } else if (char === '"' || char === "'") quote = char
      else if (char === '#' && (at === 0 || /\s/.test(line[at - 1] as string))) {
        return [line.slice(at + 1).trim()]
      }
    }
    return []
  })
}
