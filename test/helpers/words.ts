// The words that nothing a person reads or types may hold. They are the last
// column of the table in docs/design/spec.md, under "Words": each has a word that takes
// its place there. Keep this list in step with that table.
//
//   console     ->  launcher
//   asset       ->  item, or the library for all of them
//   transcript  ->  conversation
//   compact     ->  summarize, summary
//   browser     ->  the library
//   pane        ->  the library
//   past conversation  ->  conversation: it is already what a session left behind
//
// What the model reads follows the same list, and `staging.test.ts` holds it
// to it: the list a session is handed, the search agent's file and the head
// of a search copy. A change there moves the measured numbers, so it is
// followed by a new run of the benchmark.
export const RULED_OUT = [
  'console',
  'asset',
  'transcript',
  'compact',
  'browser',
  'pane',
  'past conversation',
] as const

const AS_WORDS = new RegExp(`\\b(${RULED_OUT.join('|')})(s|ed|ing)?\\b`, 'gi')

/** The ruled-out words a text holds, as whole words, in the form they appear in. */
export function ruledOut(text: string): string[] {
  return [...new Set(text.match(AS_WORDS) ?? [])]
}
