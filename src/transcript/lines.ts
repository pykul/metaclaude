import { createReadStream } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

/**
 * The longest line that is kept whole, in characters. A longer line is cut,
 * so it no longer parses and is counted as unreadable. This bounds memory for
 * a damaged file, such as one with no line breaks at all.
 */
export const MAX_LINE_LENGTH = 64 * 1024 * 1024

const CHUNK_BYTES = 1024 * 1024

/**
 * Yields a file's lines one at a time, without loading the file. A transcript
 * can be hundreds of megabytes, and a single line can be several. Each chunk
 * is searched once, however long the line it belongs to.
 */
export async function* readLines(
  path: string,
  maxLineLength = MAX_LINE_LENGTH,
): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8')
  const stream = createReadStream(path, { highWaterMark: CHUNK_BYTES })
  // The pieces of the line being read, and its full length so far.
  let pieces: string[] = []
  let length = 0
  const add = (piece: string) => {
    if (length < maxLineLength) pieces.push(piece.slice(0, maxLineLength - length))
    length += piece.length
  }
  const take = () => {
    const line = pieces.length === 1 ? (pieces[0] as string) : pieces.join('')
    pieces = []
    length = 0
    return line
  }

  for await (const chunk of stream) {
    const text = decoder.write(chunk as Buffer)
    let start = 0
    for (;;) {
      const end = text.indexOf('\n', start)
      if (end === -1) break
      add(text.slice(start, end))
      yield take()
      start = end + 1
    }
    if (start < text.length) add(text.slice(start))
  }
  const rest = decoder.end()
  if (rest.length > 0) add(rest)
  if (length > 0) yield take()
}
