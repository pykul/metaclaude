// The made-up world of the recording at the top of the README: two instances,
// "work" and "personal", and the conversations they hold. Nothing in it comes
// from a real instance. It tells the same story as the pictures do: a nightly
// import job that fails on empty files.
//
// The long conversation holds one decision that was made one way first and
// another way later, which is what the question in the recording asks about.

import { mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { savePins } from '../../src/assets/pins.ts'
import { addInstance, emptyConfig, saveConfig } from '../../src/instances/config.ts'

/** The conversation the recording starts a new session with: the long one of "work". */
export const LONG = {
  sessionId: '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
  title: 'Nightly import job fails on empty files',
}

/**
 * The words the recording types into the library. They were said in the long
 * conversation of "work" and in one conversation of "personal", so the
 * results show two instances, and in no memory file or skill, so the long
 * conversation is the first result.
 */
export const SEARCH = 'empty files'

/** The memory file of "work" that is pinned, by its path in the instance. */
export const PINNED = 'rules/git.md'

/**
 * What the recording types. It asks for two sentences, so that the last
 * frame can hold the question, the whole answer and where it came from. A
 * longer answer scrolls its own first lines off the window.
 */
export const QUESTION =
  'What did we decide about empty files in the nightly import, and why? Two sentences.'

/**
 * What the last frame of a take has to hold: the question, the whole answer
 * and where it came from. The answer is whole when the question is still on
 * the window above it. It is right when it says what was decided in the end,
 * and it names its source when it names the conversation, by its ID or by
 * its name.
 *
 * Only the answer itself counts. The row under the prompt names the
 * conversation in every take. And while the search runs in the background,
 * Claude says that it is waiting, and may name the conversation there: so the
 * answer is what stands after the search's message has arrived, where the
 * window shows one, and above the prompt.
 */
export function lastFrameHolds(window: string): {
  question: boolean
  answer: boolean
  source: boolean
} {
  const lines = window.split('\n')
  // The question as Claude Code shows it once it is asked. It may be wrapped over two lines.
  const asked = lines.findIndex((line) => line.includes('What did we decide about empty files'))
  // The prompt sits between two rules, under what was said.
  const rules = lines.flatMap((line, index) => (/^─{20,}/.test(line.trim()) ? [index] : []))
  const prompt = rules.length >= 2 ? (rules[rules.length - 2] as number) : lines.length
  // "› Message from @…" is the line Claude Code shows when the background search reports.
  const reported = lines.findLastIndex(
    (line, index) => index > asked && index < prompt && /^\s*› Message from /.test(line),
  )
  const from = reported === -1 ? asked : reported
  const said = asked === -1 ? '' : lines.slice(from + 1, prompt).join('\n')
  return {
    question: asked !== -1,
    answer: /skip/i.test(said),
    source: /3f2a91c4|Nightly import job fails on empty files/.test(said),
  }
}

/** One question and its answer. */
type Exchange = readonly [asked: string, answered: string]

/** How the long conversation opens: the bug, and the first decision. */
const OPENING: Exchange[] = [
  [
    'Why does the nightly import job fail on empty files?',
    'The parser reads the header row first, and an empty file has none, so it raises before the job can skip the file.',
  ],
  [
    'What should the job do with an empty file, then?',
    'For now, fail the whole run when a file is empty, and name the file in the error. An empty file usually means the export upstream broke, and a failed run is the one thing someone looks at the next morning.',
  ],
  [
    'Fine, do that.',
    'Done. The run stops at the first empty file and names it in the error. I added a test that feeds it an empty file and checks that the run fails with the file name.',
  ],
]

/** How it turns, a day and many questions later: the decision that stands. */
const TURN: Exchange[] = [
  [
    'The nightly run failed three nights in a row. The partner sends an empty file on days with no orders, so failing the run is wrong.',
    'Agreed. An empty file is normal for that partner, and failing the run kept the real files of those nights from being imported. We decide this instead: skip empty files, log the name of each one, and report the count at the end of the run. The run fails only when every file of the night is empty, because that still means the export broke. The earlier rule, to fail the run on any empty file, is dropped.',
  ],
  [
    'Skip them, then, and add a test for the empty file case.',
    'Done. The importer skips empty files now, and logs the name of each one it skipped. The test feeds it an empty file and a normal one and checks that only the normal one is imported.',
  ],
]

const TOPICS = [
  'the column mapping',
  'the staging import',
  'the retry on a dropped connection',
  'the date parsing',
  'the duplicate check',
  'the batch size',
  'the progress log',
  'the schema check',
]

const ASKS = [
  'Can you look at how {topic} behaves when a file is very large?',
  'What would you change first in {topic}?',
  'Walk me through the last change to {topic}.',
  'Is there anything in {topic} that worries you?',
  'How do we test {topic} before the next release?',
  'Summarize where we are with {topic}.',
  'Do the logs tell us enough about {topic}?',
]

const SAYS = [
  'I read through the module and its callers. The control flow is plain, and the one surprise is how errors are wrapped twice on the way up.',
  'The tests cover the usual files well. The paths taken after a timeout are thin, and I would add cases there before changing behavior.',
  'Nothing here needs a rewrite. A handful of names could say more about what they hold, and one function does two jobs.',
  'The logs give the file name and the duration. They do not say which branch was taken, which is what we wanted last time.',
  'I would keep the interface as it is and move the parsing behind it, so that callers stop depending on the shape of a row.',
  'I split the change in two: the first only moves code, the second changes behavior.',
  'I ran the suite locally and against staging. Both are green, and the timings are within the usual spread.',
  'I left the behavior unchanged and wrote down the two edge cases I am unsure about, so we can decide them together.',
]

// A small generator with a fixed seed, so the filler is the same every time.
function sequence(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

function filler(count: number, seed: number): Exchange[] {
  const random = sequence(seed)
  const pick = <T>(pool: readonly T[]): T => pool[Math.floor(random() * pool.length)] as T
  return Array.from({ length: count }, () => [
    pick(ASKS).replace('{topic}', pick(TOPICS)),
    `${pick(SAYS)} ${pick(SAYS)}`,
  ])
}

/** The exchanges of the long conversation, in order: 73 of them. */
export function longConversation(): Exchange[] {
  return [...OPENING, ...filler(42, 7), ...TURN, ...filler(26, 11)]
}

/**
 * A conversation as Claude Code writes one: a JSON object a line.
 *
 * @param end when its last turn was said. The turns before it are a few minutes apart.
 */
export function transcriptOf(
  sessionId: string,
  title: string,
  cwd: string,
  exchanges: readonly Exchange[],
  end: Date,
): string {
  const lines: string[] = []
  const turns = exchanges.length * 2
  let entry = 0
  const say = (role: 'user' | 'assistant', text: string) => {
    entry++
    const common = {
      uuid: `${sessionId.slice(0, 24)}${String(entry).padStart(12, '0')}`,
      // Four minutes between turns, counted back from the last one.
      timestamp: new Date(end.getTime() - (turns - entry) * 4 * 60 * 1000).toISOString(),
      cwd,
      sessionId,
      version: '2.1.337',
      gitBranch: 'main',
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
  for (const [asked, answered] of exchanges) {
    say('user', asked)
    say('assistant', answered)
  }
  lines.push(JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId }))
  return `${lines.join('\n')}\n`
}

/** Claude Code's name for a project's folder: the working folder with every other character as `-`. */
const projectName = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-')

interface Made {
  instance: 'work' | 'personal'
  sessionId: string
  title: string
  /** The folder it ran in, under the home folder. */
  folder: string
  exchanges: Exchange[]
  end: string
}

/** Every conversation of the two instances. The long one is the newest of "work". */
export function conversations(): Made[] {
  return [
    {
      instance: 'work',
      sessionId: LONG.sessionId,
      title: LONG.title,
      folder: 'work/importer',
      exchanges: longConversation(),
      end: '2026-11-20T09:07:00.000Z',
    },
    {
      instance: 'work',
      sessionId: '8c1d0b7e-1a2b-4c3d-8e4f-5a6b7c8d9e0f',
      title: 'Move the importer to streaming reads',
      folder: 'work/importer',
      exchanges: filler(9, 23),
      end: '2026-11-18T15:40:00.000Z',
    },
    {
      instance: 'work',
      sessionId: '51aa9e02-9f8e-4d7c-8b6a-5f4e3d2c1b0a',
      title: 'Why is the staging import slow?',
      folder: 'work/importer',
      exchanges: filler(6, 31),
      end: '2026-11-12T11:15:00.000Z',
    },
    {
      instance: 'personal',
      sessionId: 'a04c77d1-3c2b-4a1f-9e8d-7c6b5a493827',
      title: 'Shell script to tidy downloads',
      folder: 'scripts',
      exchanges: [
        [
          'Write a shell script that moves files older than a month out of my downloads folder.',
          'Here is one. It lists what it would move first, and moves only when you pass it a flag, so a first run changes nothing.',
        ],
        [
          'Can it leave empty files alone?',
          'Yes. find . -type f -empty lists the empty files, and the script now leaves those out.',
        ],
      ],
      end: '2026-11-16T19:02:00.000Z',
    },
  ]
}

/**
 * Takes out what a session left in the two instances: every conversation that
 * is not one of the made-up ones. A take asks about empty files, so its own
 * conversation would be the first thing the next take's search finds.
 */
export function forgetSessions(home: string): void {
  const made = new Set(conversations().map((item) => item.sessionId))
  for (const name of ['work', 'personal']) {
    const projects = join(home, `.claude-${name}`, 'projects')
    let folders: string[]
    try {
      folders = readdirSync(projects)
    } catch {
      continue
    }
    for (const folder of folders) {
      for (const entry of readdirSync(join(projects, folder))) {
        // A conversation's file, or the folder Claude Code keeps beside it.
        if (!made.has(entry.replace(/\.jsonl$/, ''))) {
          rmSync(join(projects, folder, entry), { recursive: true, force: true })
        }
      }
    }
  }
}

/**
 * Writes the world under a home folder: the two instances as `~/.claude-work`
 * and `~/.claude-personal`, their conversations, the folders those ran in,
 * and Metaclaude's own folder with the two instances in it.
 *
 * Both instances take the key from the environment at each launch. It is
 * stored nowhere. "work" starts on the smallest model.
 */
export function writeWorld(home: string): void {
  const mclaudeHome = join(home, '.mclaude')
  let config = emptyConfig()
  for (const name of ['work', 'personal'] as const) {
    const configDir = join(home, `.claude-${name}`)
    mkdirSync(configDir, { recursive: true })
    // No tip under the spinner while Claude works: it would be read as part of the answer.
    // https://code.claude.com/docs/en/settings.md
    writeFileSync(join(configDir, 'settings.json'), `${JSON.stringify({ spinnerTipsEnabled: false }, null, 2)}\n`)
    config = addInstance(
      config,
      {
        name,
        configDir,
        env: {},
        passEnv: ['ANTHROPIC_API_KEY'],
        defaultFlags: name === 'work' ? ['--model', 'haiku'] : [],
      },
      mclaudeHome,
    )
  }
  saveConfig(mclaudeHome, config)
  for (const made of conversations()) {
    const cwd = join(home, made.folder)
    mkdirSync(cwd, { recursive: true })
    const project = join(home, `.claude-${made.instance}`, 'projects', projectName(cwd))
    mkdirSync(project, { recursive: true })
    const file = join(project, `${made.sessionId}.jsonl`)
    const end = new Date(made.end)
    writeFileSync(file, transcriptOf(made.sessionId, made.title, cwd, made.exchanges, end))
    // The file is as old as its last turn, as one that Claude Code wrote would be.
    utimesSync(file, end, end)
  }
  // Something to see in the folder the session starts in.
  writeFileSync(
    join(home, 'work/importer/import.py'),
    ['def run(path):', '    rows = read(path)', '    return rows', ''].join('\n'),
  )
  // Something is pinned, so the library's first group is not empty: a rule of "work".
  // It says nothing of the importer, so it cannot answer the question, and it
  // does not hold the words the recording searches for. Its name is short: the
  // row under the prompt names what is attached, and has one line for it.
  mkdirSync(join(home, '.claude-work/rules'), { recursive: true })
  writeFileSync(
    join(home, '.claude-work', PINNED),
    [
      '# Git',
      '',
      '- A branch is named for what its change does.',
      '- Every change gets a second pair of eyes before it is merged.',
      '- Deploys are frozen on Fridays from 14:00 UTC until Monday morning.',
      '',
    ].join('\n'),
  )
  savePins(mclaudeHome, [
    {
      asset: { instance: 'work', kind: 'memory', name: PINNED },
      useFor: '',
      addedAt: '2026-11-10T08:00:00.000Z',
    },
  ])
}
