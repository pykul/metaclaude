// A recording of a terminal, as asciinema writes it (asciicast v3), and the
// two things the demo does with one: it shortens waiting time, and it looks
// for anything in it that must not be shown.
//
// The file is a header, then one event a line: `[interval, code, data]`. The
// interval is the time since the event before it, in seconds. `o` is output,
// `m` a marker, which the demo sets with a key while it records, `r` a
// resize, `x` the end.
// https://docs.asciinema.org/manual/asciicast/v3/
//
// Nothing here changes what the terminal showed. Every output event is kept
// as it is. Only the time between events changes: the lead-in before the
// first marker plays at once, a stretch between two markers that was only
// waiting is played faster, and what came after the last marker is left off.

export type CastEvent = [interval: number, code: string, data: string]

export interface Cast {
  header: Record<string, unknown>
  events: CastEvent[]
}

export function parseCast(text: string): Cast {
  const lines = text.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('#'))
  const header = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>
  if (header.version !== 3) throw new Error('The recording is not an asciicast v3 file.')
  const events = lines.slice(1).map((line) => JSON.parse(line) as CastEvent)
  return { header, events }
}

export function writeCast(cast: Cast): string {
  const lines = [JSON.stringify(cast.header), ...cast.events.map((event) => JSON.stringify(event))]
  return `${lines.join('\n')}\n`
}

/** How long the recording plays, in seconds. */
export function duration(cast: Cast): number {
  return cast.events.reduce((sum, [interval]) => sum + interval, 0)
}

/** How many markers the recording holds. */
export function markerCount(cast: Cast): number {
  return cast.events.filter(([, code]) => code === 'm').length
}

/** A stretch between two markers that is only waiting, and how long it may play. */
export interface Wait {
  /** The marker it starts at, counted from 0. It ends at the next one. */
  from: number
  /** The longest it may last, in seconds. A shorter stretch is left as it is. */
  atMost: number
}

/**
 * The recording as it is shown.
 *
 * - It starts at the first marker: what came before it is on the screen in
 *   the first frame.
 * - Each stretch in `waits` plays in at most the time given, by playing all
 *   of its events faster. None is dropped.
 * - It ends at the last marker.
 *
 * The markers themselves are taken out.
 */
export function shorten(cast: Cast, waits: readonly Wait[]): Cast {
  const marks = cast.events.flatMap(([, code], index) => (code === 'm' ? [index] : []))
  if (marks.length < 2) throw new Error('The recording needs a marker at its start and at its end.')
  const first = marks[0] as number
  const last = marks[marks.length - 1] as number
  const factor = new Array<number>(cast.events.length).fill(1)
  for (const wait of waits) {
    const from = marks[wait.from]
    const to = marks[wait.from + 1]
    if (from === undefined || to === undefined) {
      throw new Error(`The recording has no stretch that starts at marker ${wait.from}.`)
    }
    // An event's interval is the time before it, so the stretch is the events after `from` up to `to`.
    let length = 0
    for (let index = from + 1; index <= to; index++) length += (cast.events[index] as CastEvent)[0]
    if (length > wait.atMost) {
      for (let index = from + 1; index <= to; index++) factor[index] = wait.atMost / length
    }
  }
  const events: CastEvent[] = []
  // The time of a marker that is taken out goes to the event after it.
  let carried = 0
  cast.events.slice(0, last + 1).forEach(([interval, code, data], index) => {
    const time = index <= first ? 0 : interval * (factor[index] as number)
    if (code === 'm') {
      carried += time
      return
    }
    events.push([round(time + carried), code, data])
    carried = 0
  })
  return { header: cast.header, events }
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000

/** Everything the terminal was sent, as one text. */
export function outputOf(cast: Cast): string {
  return cast.events
    .filter(([, code]) => code === 'o')
    .map(([, , data]) => data)
    .join('')
}

/** A terminal's output without its control sequences: the characters a person could read. */
export function readable(output: string): string {
  return (
    output
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control sequences start with the escape character
      .replace(/\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g, '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control sequences start with the escape character
      .replace(/\u001B\[[0-9;?<=>]*[ -/]*[@-~]/g, '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control sequences start with the escape character
      .replace(/\u001B[@-Z\\-_()][0-9A-Za-z]?/g, '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: what is left of the control characters
      .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
  )
}

/** What must not be in a recording. */
export interface Private {
  /** A key, or empty when there is none to look for. */
  key: string
  /** The name of the person at the machine. */
  user: string
  /** The name of the machine. */
  host: string
  /** Folders of the machine: the home folder, the repository, the folder the demo runs in. */
  folders: string[]
}

/** The shortest piece of a key that is looked for. A key drawn in a masked form shows about this much. */
const KEY_PIECE = 6

/** Roots that a path of a real machine starts with. `~/work/importer` is not one. */
const REAL_PATH = /(?:\/(?:home|Users|mnt|tmp|var|private|root|usr|opt|etc)\/|[A-Z]:\\)[^\s"']*/

/**
 * What a recording holds that it must not, each as a word that names the
 * kind and never the thing found. Empty when it is clean. The text is looked
 * at as it was sent and as it reads without control sequences, in any case.
 */
export function leaks(cast: Cast, secret: Private): string[] {
  const output = outputOf(cast)
  const texts = [output, readable(output), JSON.stringify(cast.header)]
  const lower = texts.map((text) => text.toLowerCase())
  const holds = (needle: string) =>
    needle !== '' && lower.some((text) => text.includes(needle.toLowerCase()))
  const found = new Set<string>()
  if (secret.key) {
    if (holds(secret.key)) found.add('the key')
    // Any piece of it, past the start that every key of its kind shares.
    const body = secret.key.replace(/^sk-ant-[a-z0-9]+-/i, '')
    for (let at = 0; at + KEY_PIECE <= body.length; at++) {
      if (texts.some((text) => text.includes(body.slice(at, at + KEY_PIECE)))) {
        found.add('a part of the key')
        break
      }
    }
  }
  // The shape of a key, whoever's it is.
  if (texts.some((text) => /sk-ant-|sk-[A-Za-z0-9_-]{20,}/.test(text))) found.add('the shape of a key')
  if (secret.user.length >= 3 && holds(secret.user)) found.add('the user name')
  if (secret.host.length >= 3 && holds(secret.host)) found.add('the host name')
  if (secret.folders.some((folder) => folder.length > 1 && holds(folder))) found.add('a folder of this machine')
  // The header names the shell that was recorded, which is a path and says nothing of the person.
  if ([output, readable(output)].some((text) => REAL_PATH.test(text))) found.add('a real path')
  return [...found]
}
