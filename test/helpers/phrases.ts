// The phrases that a document or a comment of this repository does not use.
//
// A document says what Metaclaude is and why. A comment says what the code
// does and why. Neither speaks of a person who asked for something, or of the
// steps in which the program was built: a reader who was in no conversation
// about the project could not follow that, and git keeps how a thing came to
// be. `test/conversation-phrases.test.ts` holds every committed document,
// every comment and every test name to this list. It is the one place where
// the list is kept.

/** Each phrase is written in lower case. `phrasesIn` says how one is looked for. */
export const CONVERSATION_PHRASES: readonly string[] = [
  // People and requests.
  'asked for on',
  'asked about on',
  'asked on',
  'the owner',
  'we decided',
  'you showed me',
  'tell me',
  'do not reopen',
  'the user asked',
  'the user said',
  'the user saw',
  'the user wanted',
  // The steps in which the program was built.
  'kickoff',
  'milestone',
  'build plan',
  'wait for a go',
  'waits for a go',
  '(proposal)',
]

/**
 * The phrases of the list that a text holds. A phrase is found in any letter
 * case, with any white space between its words, and as whole words, so that
 * a phrase is not found inside a longer word. A plural counts too.
 */
export function phrasesIn(text: string): string[] {
  return CONVERSATION_PHRASES.filter((phrase) => {
    const words = phrase
      .split(' ')
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+')
    return new RegExp(`(?<![a-z])${words}(?:s|es)?(?![a-z])`, 'i').test(text)
  })
}
