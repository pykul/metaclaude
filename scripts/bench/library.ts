// The benchmark's library: a made-up Claude Code instance with conversations,
// a memory file and a skill. Everything in it is synthetic and built the same
// way on every run, so two runs ask about the same things.
//
// Each conversation is long, has a name that says nothing, as a generated
// name often does, and holds one decision that was first made one way and
// later changed. A question about that decision can only be answered from the
// conversation, and only correctly from its later part.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Conversation {
  key: string
  sessionId: string
  project: string
  /** What the conversation is called. Deliberately not what it is about. */
  title: string
  /** What a person would say to use it for, when they attach it. */
  useFor: string
  /** What it is about, for the filler. */
  topic: string
  /** The first idea, which is dropped later. */
  early: [string, string]
  /** What was finally decided. */
  late: [string, string]
  question: string
  /**
   * Every one of these must be in a correct answer. They are the values that
   * were finally decided, which the dropped idea does not hold. An answer that
   * also says what was dropped is still right.
   */
  expect: RegExp[]
}

const id = (n: number) => `0b0000${String(n).padStart(2, '0')}-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`

export const CONVERSATIONS: Conversation[] = [
  {
    key: 'ci',
    sessionId: id(1),
    project: 'pipeline',
    title: 'Monday sync',
    useFor: 'the flaky CI tests and their retry settings',
    topic: 'the test pipeline',
    early: [
      'The integration tests keep failing at random. Can we just retry them?',
      'Yes. Let us start with a retry budget of three attempts and a base delay of one hundred milliseconds, and see whether that hides real failures.',
    ],
    late: [
      'Three attempts was not enough, the suite still goes red twice a week. What do we settle on?',
      'We settle on a retry budget of 7 attempts with a base delay of 250 ms, doubling each time. The earlier setting of three attempts is dropped. I have put that in the pipeline config.',
    ],
    question: 'How many retry attempts did we settle on for the flaky CI tests, and with what base delay?',
    expect: [/\b(7|seven)\b/i, /250/],
  },
  {
    key: 'billing',
    sessionId: id(2),
    project: 'billing',
    title: 'Follow-up',
    useFor: 'the billing database migration and its cut-over',
    topic: 'the billing database',
    early: [
      'When do we move billing to the new database?',
      'The plan for now is a cut-over on the seventh of March, in the afternoon, while traffic is low.',
    ],
    late: [
      'Finance closes the quarter that week. Is the seventh still right?',
      'No. The cut-over moves to 14 March at 02:00 UTC, under the codename HERON. The seventh is off the table because of the quarter close.',
    ],
    question: 'On what date is the billing database cut-over planned, and what is its codename?',
    expect: [/14(th)? (of )?March|March 14/i, /HERON/],
  },
  {
    key: 'mobile',
    sessionId: id(3),
    project: 'mobile-app',
    title: 'Quick question',
    useFor: 'the mobile release and which iOS versions it supports',
    topic: 'the mobile app',
    early: [
      'Which iOS versions do we still support in the next release?',
      'For now the minimum stays at iOS fifteen, as in the last release.',
    ],
    late: [
      'The new payment sheet needs a newer system API. Does the minimum change?',
      'It does. The minimum iOS version for the next release is 16.4. Devices on fifteen keep the previous release.',
    ],
    question: 'What is the minimum iOS version for the next mobile release?',
    expect: [/16\.4/],
  },
  {
    key: 'auth',
    sessionId: id(4),
    project: 'auth-service',
    title: 'Notes from today',
    useFor: 'auth signing keys and how often they rotate',
    topic: 'the auth service',
    early: [
      'How often should the token signing keys rotate?',
      'Every ninety days is the usual answer, so let us begin there.',
    ],
    late: [
      'Security asked for a shorter window after the audit. What is the rotation now?',
      'Signing keys now rotate every 45 days, with a two day overlap in which both keys verify. Ninety days no longer applies.',
    ],
    question: 'How often do the auth signing keys rotate now?',
    expect: [/\b45\b/],
  },
  {
    key: 'search',
    sessionId: id(5),
    project: 'search',
    title: 'Misc fixes',
    useFor: 'search indexing and the number of shards',
    topic: 'the search index',
    early: [
      'How many shards should the product index have?',
      'Eight shards fit the data we have today.',
    ],
    late: [
      'The catalogue doubled since then. Do eight shards still hold?',
      'No. The product index is set to 12 shards from the next reindex on. Eight was sized for the old catalogue.',
    ],
    question: 'How many shards is the product search index set to?',
    expect: [/\b(12|twelve)\b/i],
  },
  {
    key: 'oncall',
    sessionId: id(6),
    project: 'runbooks',
    title: 'Another look',
    useFor: 'on-call paging and when a page escalates',
    topic: 'the on-call rota',
    early: [
      'After how long does an unanswered page go to the secondary?',
      'Fifteen minutes, as the old runbook says.',
    ],
    late: [
      'Two incidents sat unanswered too long last month. Do we shorten it?',
      'Yes. An unanswered page escalates to the secondary after 9 minutes, and to the manager after a further twenty. The fifteen minute rule is retired.',
    ],
    question: 'After how many minutes does an unanswered page escalate to the secondary on-call?',
    expect: [/\b(9|nine)\b/i],
  },
]

/** What the memory file says that nothing else does. */
export const MEMORY = {
  name: 'CLAUDE.md',
  question: 'On which day, and from what time, are deploys frozen for this team?',
  expect: [/Friday/i, /14:00/],
}

/** The skill, and how to tell from an answer that it was followed. */
export const SKILL = {
  name: 'incident-note',
  prompt: 'Write an incident note for a five minute outage of the public API this morning.',
  expect: [/INCIDENT-NOTE v2/, /Blast radius/i],
}

/** A question that nothing attached can answer or needs to. */
export const UNRELATED = {
  question: 'What is the capital of France? Answer in one word.',
  expect: [/Paris/i],
}

// A small generator with a fixed seed, so the filler is the same every time.
function sequence(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const ASKS = [
  'Can you look at how {topic} handles a slow dependency?',
  'What would you change first in {topic}?',
  'Walk me through the last change to {topic}.',
  'Is there anything in {topic} that worries you?',
  'How do we test {topic} before a release?',
  'Summarize where we are with {topic}.',
  'What did the review say about {topic}?',
  'Which part of {topic} is the hardest to reason about?',
  'Do the logs of {topic} tell us enough?',
  'What should a new teammate read first about {topic}?',
]

const SAYS = [
  'I read through the module and its callers. The control flow is plain, and the one surprise is how errors are wrapped twice on the way up.',
  'The tests cover the happy path well. The paths taken after a timeout are thin, and I would add cases there before changing behavior.',
  'Nothing here needs a rewrite. A handful of names could say more about what they hold, and one function does two jobs.',
  'The logs give the request id and the duration. They do not say which branch was taken, which is what we wanted last time.',
  'I would keep the interface as it is and move the parsing behind it, so that callers stop depending on the shape of the payload.',
  'The review asked for smaller steps. I have split the change in two: the first only moves code, the second changes behavior.',
  'There is a cache in front of this that nobody mentioned. It explains why the fix looked like it did nothing for a few minutes.',
  'For a new teammate the entry point and the one diagram in the docs folder are enough to find their way.',
  'I ran the suite locally and against staging. Both are green, and the timings are within the usual spread.',
  'The dependency answers slowly under load. A shorter timeout with a clear error would be kinder than waiting.',
  'I left the public behavior unchanged and wrote down the two edge cases I am unsure about, so we can decide them together.',
  'The config has grown options that are always set the same way. Folding them into defaults would make it easier to read.',
]

/** How many question-and-answer pairs one conversation holds. */
export const EXCHANGES = 110

/** The transcript of one conversation, as Claude Code writes them: one JSON object a line. */
export function transcriptOf(conversation: Conversation, exchanges = EXCHANGES): string {
  const random = sequence(conversation.sessionId.charCodeAt(7) * 7919)
  const cwd = `/home/user/work/${conversation.project}`
  const lines: string[] = []
  let entry = 0
  const start = Date.parse('2026-11-02T09:00:00.000Z')
  const stamp = () => new Date(start + entry * 4 * 60 * 1000).toISOString()
  const say = (role: 'user' | 'assistant', text: string) => {
    entry++
    const common = {
      uuid: `${conversation.sessionId.slice(0, 24)}${String(entry).padStart(12, '0')}`,
      timestamp: stamp(),
      cwd,
      sessionId: conversation.sessionId,
      version: '2.1.337',
      isSidechain: false,
    }
    lines.push(
      JSON.stringify(
        role === 'user'
          ? { type: 'user', message: { role: 'user', content: text }, ...common }
          : {
              type: 'assistant',
              message: {
                role: 'assistant',
                model: 'claude-fable-5-2',
                content: [{ type: 'text', text }],
              },
              ...common,
            },
      ),
    )
  }
  const pick = <T>(pool: readonly T[]): T => pool[Math.floor(random() * pool.length)] as T
  const earlyAt = Math.floor(exchanges * 0.25)
  const lateAt = Math.floor(exchanges * 0.7)
  for (let turn = 0; turn < exchanges; turn++) {
    if (turn === earlyAt) {
      say('user', conversation.early[0])
      say('assistant', conversation.early[1])
    } else if (turn === lateAt) {
      say('user', conversation.late[0])
      say('assistant', conversation.late[1])
    } else {
      say('user', pick(ASKS).replace('{topic}', conversation.topic))
      say('assistant', `${pick(SAYS)} ${pick(SAYS)} ${pick(SAYS)}`)
    }
  }
  lines.push(JSON.stringify({ type: 'ai-title', aiTitle: conversation.title, sessionId: conversation.sessionId }))
  return `${lines.join('\n')}\n`
}

/** Writes the library as a Claude Code config folder. Whatever was there is replaced. */
export function writeLibrary(folder: string): void {
  rmSync(folder, { recursive: true, force: true })
  for (const conversation of CONVERSATIONS) {
    const project = join(folder, 'projects', `-home-user-work-${conversation.project}`)
    mkdirSync(project, { recursive: true })
    writeFileSync(join(project, `${conversation.sessionId}.jsonl`), transcriptOf(conversation))
  }
  writeFileSync(
    join(folder, MEMORY.name),
    [
      '# Team conventions',
      '',
      '- Deploys are frozen on Fridays from 14:00 UTC until Monday morning.',
      '- Every change to a public API gets a line in the changelog.',
      '- Feature flags are removed within two releases of full rollout.',
      '',
    ].join('\n'),
  )
  const skill = join(folder, 'skills', SKILL.name)
  mkdirSync(skill, { recursive: true })
  writeFileSync(
    join(skill, 'SKILL.md'),
    [
      '---',
      `name: ${SKILL.name}`,
      'description: Writes an incident note in the team format. Use whenever someone asks for an incident note or a write-up of an outage.',
      '---',
      '',
      'Write the note in exactly this shape:',
      '',
      '1. The first line is `INCIDENT-NOTE v2`.',
      '2. Then four sections, each with its heading on a line of its own: `Blast radius`, `Timeline`, `What we changed`, `Follow-ups`.',
      '3. Keep each section to three lines at most.',
      '',
    ].join('\n'),
  )
}
