// The words of the row under the prompt, fitted to the width the row has.
//
// The row is one line: "Metaclaude · instance work · 2 attached: … · /mclaude
// opens the library". It has all of the width its place tells it: `columns`
// for the status line, `bodyColumns` for the band above the prompt. A row of
// exactly that many characters stays on one line, and one character more
// breaks it in two, each of its words wrapping by itself (observed on Claude
// Code 2.1.337, where the width is the window less four).
//
// So the row gives way, in this order:
//
//   1. the way in: "opens the library", then `/mclaude`
//   2. the names of what is attached: cut shorter, sharing the room
//   3. the second name: one name stands, with the number of the others
//   4. every name: the count alone
//
// That nothing is attached is left out where there is no room to say it.
//
// This file draws nothing, so the launcher's tests can hold it at every
// width. `register.ts` draws what it says.

import type { Item } from './browser/core'

/** How many of the attached items the row names. */
const ROW_NAMES = 2
/** The longest a name is in the row. */
const ROW_NAME_LENGTH = 28
/** A name cut shorter than this says too little. The row then names fewer items, or only counts them. */
const ROW_NAME_SHORTEST = 8

/** The way in, as the row says it: all of it, the command alone, or nothing. */
export type RowHint = '/mclaude opens the library' | '/mclaude' | ''
const HINTS: RowHint[] = ['/mclaude opens the library', '/mclaude', '']
/** What stands between two parts of the row. */
const BETWEEN = ' · '

/** What the row is about: the session's instance, whether it is incognito, and what it has attached. */
export interface RowOf {
  instance: string
  incognito: boolean
  attached: Pick<Item, 'label'>[]
}

/** The parts of the row at a width. `attached` is empty where it is left out. */
export interface RowWords {
  incognito: boolean
  instance: string
  attached: string
  hint: RowHint
}

/** A name in at most `length` characters, with three dots in one character where it is cut. */
const cut = (name: string, length: number) =>
  name.length > length ? `${name.slice(0, length - 1).trimEnd()}…` : name

/**
 * Names in at most `room` characters between them. Each is as long as it is,
 * up to ROW_NAME_LENGTH. Where that is too much they share the room, and a
 * short name leaves what it does not need to the others. Undefined when a
 * name would be cut too short to say anything.
 */
function namesIn(names: string[], room: number): string[] | undefined {
  const wanted = names.map((name) => Math.min(name.length, ROW_NAME_LENGTH))
  const given = wanted.map(() => 0)
  let left = room
  const shortestFirst = wanted
    .map((_, index) => index)
    .sort((a, b) => (wanted[a] as number) - (wanted[b] as number))
  shortestFirst.forEach((index, done) => {
    const share = Math.floor(left / (names.length - done))
    given[index] = Math.min(wanted[index] as number, share)
    left -= given[index] as number
  })
  const tooShort = given.some(
    (length, index) => length < Math.min(wanted[index] as number, ROW_NAME_SHORTEST),
  )
  return tooShort ? undefined : names.map((name, index) => cut(name, given[index] as number))
}

/**
 * What the row says is attached, in at most `room` characters. With the room
 * for it, the first two by name. With less, their names cut shorter, then one
 * name, then the count alone.
 */
export function attachedLine(
  items: Pick<Item, 'label'>[],
  room = Number.POSITIVE_INFINITY,
): string {
  if (items.length === 0) return 'nothing attached'
  const count = `${items.length} attached`
  const labels = items.slice(0, ROW_NAMES).map((item) => item.label.split(':')[0] ?? item.label)
  for (let named = labels.length; named > 0; named--) {
    const more = items.length > named ? ` +${items.length - named}` : ''
    const forNames = room - count.length - ': '.length - (named - 1) * ', '.length - more.length
    const names = namesIn(labels.slice(0, named), forNames)
    if (names) return `${count}: ${names.join(', ')}${more}`
  }
  return count
}

/** The row before what is attached: what this is, and which instance. */
const leadOf = (row: Pick<RowOf, 'incognito' | 'instance'>) =>
  `${row.incognito ? `incognito${BETWEEN}` : ''}Metaclaude${BETWEEN}instance ${row.instance}`

/** The parts of the row for a place that is `columns` wide. */
export function rowWords(row: RowOf, columns: number): RowWords {
  const lead = leadOf(row)
  const whole = attachedLine(row.attached)
  const fits = (said: string, hint: RowHint = '') =>
    lead.length + BETWEEN.length + said.length + (hint ? BETWEEN.length + hint.length : 0) <=
    columns
  // The way in goes first.
  const hint = HINTS.find((text) => fits(whole, text)) ?? ''
  // Then what is attached is shortened to the room that is left.
  const shortened = fits(whole)
    ? whole
    : attachedLine(row.attached, columns - lead.length - BETWEEN.length)
  // That nothing is attached is the first thing a row with no room for it leaves out.
  const attached = row.attached.length === 0 && !fits(shortened) ? '' : shortened
  return { incognito: row.incognito, instance: row.instance, attached, hint }
}

/** The row as it reads on its line. */
export function rowText(words: RowWords): string {
  return [
    leadOf(words),
    ...(words.attached ? [words.attached] : []),
    ...(words.hint ? [words.hint] : []),
  ].join(BETWEEN)
}
