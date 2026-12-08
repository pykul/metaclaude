// The recording at the top of the README, `docs/demo.gif`: the move on the
// screens. Metaclaude's first screen, the library, a search for a long
// conversation, "New session with this attached", and then a real Claude Code
// session that is asked something only that conversation knows, and answers.
//
// It makes model requests, so it costs money and, like the benchmark, is run
// by hand only: a few short requests for each take, on the smallest model.
// Three takes cost one cent on Claude Code 2.1.339 (8 December 2026). It
// needs ANTHROPIC_API_KEY in the environment and passes it on in the
// environment only.
//
// Everything it uses is made up and thrown away: two instances, "work" and
// "personal", with the conversations of `world.ts`, in a home folder of their
// own under the system's temporary folder. They are not under `.dev/`: a
// path under the repository can hold a user name, and Claude Code puts paths
// into what the model reads, so the recording's folders sit where no path
// names anybody. No real instance is read, written or started.
//
// A session that starts with a key in its environment is asked by Claude Code
// whether to use it, and that question shows a masked form of the key. So a
// warm-up starts the session once, unrecorded, and answers what Claude Code
// asks only once: its first-run questions, the trust in the folder, and the
// key. The answer about the key leaves the end of the key in the made-up
// instance's own state file, which is why that instance is deleted when the
// recording is done.
//
// What is recorded is what the terminal showed. `cast.ts` shortens waiting
// time and changes nothing else. Before a take is kept, its text is searched
// for the key and any part of it, the user's name, the machine's name and any
// real path. A take that holds one is deleted, not fixed.
//
// It needs tmux, asciinema 3 and agg: on the PATH, or in `.dev/tools/bin/`.
// https://docs.asciinema.org/manual/cli/  https://docs.asciinema.org/manual/agg/
//
// usage: bun scripts/demo/run.ts [--takes 3]      the whole thing: docs/demo.gif from the first take that comes out right
//        bun scripts/demo/run.ts setup | warmup | take | render <take> | again | clean      one step at a time
//        bun scripts/demo/run.ts open | peek | press <key>...                               for looking at a window by hand

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  duration,
  leaks,
  markerCount,
  type Private,
  parseCast,
  shorten,
  writeCast,
} from './cast.ts'
import { CLAUDE_CODE, FONT_FAMILY, FONT_SIZE, LINE_HEIGHT, PIXELS, SIZE } from './frame.ts'
import { forgetSessions, lastFrameHolds, QUESTION, SEARCH, writeWorld } from './world.ts'

const ROOT = resolve(import.meta.dir, '../..')
/** Where the script keeps what it knows between its steps. Git ignores it. */
const STATE = join(ROOT, '.dev/demo/state.json')
const GIF = join(ROOT, 'docs/demo.gif')
/** The key that sets a marker in the recording. asciinema takes it, so the shell never sees it. */
const MARKER_KEY = 'C-]'
/** A tmux server of the demo's own, so that no session of the person's is touched. */
const SOCKET = 'mclaude-demo'

/**
 * The stretches of a take that are only waiting, by the marker each starts
 * at. Marker 0 is the first screen, where the recording starts.
 */
const WAITS = [
  // Marker 1 is Enter on the instance, marker 2 the session ready for a question.
  { from: 1, atMost: 1.5 },
  // Marker 3 is Enter on the question, marker 4 the answer complete.
  { from: 3, atMost: 2 },
]

/** The background and the text color of the other pictures, and a palette to go with them. */
export const THEME = [
  '1b1b1f',
  'e4e4e7',
  ...['1b1b1f', 'ff6b6b', '4eba65', 'ffc107', '7aa2f7', 'd183e8', '5fd7ff', 'e4e4e7'],
  ...['8b8b94', 'ff8787', '69db7c', 'ffd43b', '91a7ff', 'e599f7', '99e9f2', 'ffffff'],
].join(',')

interface State {
  /** The folder everything of the demo is in. */
  root: string
  /** What the model requests cost so far, in dollars, as Claude Code reported it. */
  spent: number
  takes: number
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const say = (line: string) => console.error(line)

function loadState(): State {
  if (!existsSync(STATE)) throw new Error('There is no demo set up. Run: bun scripts/demo/run.ts setup')
  const state = JSON.parse(readFileSync(STATE, 'utf8')) as State
  demoRoot = state.root
  return state
}

function saveState(state: State): void {
  mkdirSync(dirname(STATE), { recursive: true })
  writeFileSync(STATE, JSON.stringify(state))
}

/** A tool by its name: on the PATH, or in the project's own folder for tools. */
function tool(name: string): string {
  const local = join(ROOT, '.dev/tools/bin', name)
  if (existsSync(local)) return local
  const found = Bun.which(name)
  if (!found) throw new Error(`${name} is not installed. Put it on the PATH or in .dev/tools/bin/.`)
  return found
}

/** What a take must not hold. */
function secrets(root: string): Private {
  return {
    key: process.env.ANTHROPIC_API_KEY ?? '',
    user: userInfo().username,
    host: hostname().split('.')[0] ?? '',
    folders: [homedir(), ROOT, root, tmpdir()],
  }
}

/**
 * The environment of everything the demo starts: nothing of the person's but
 * the key. Every tmux command gets it, not only the first: tmux gives a new
 * window the PATH of the command that opened it, not of its server, and the
 * person's PATH would find the mclaude they have installed.
 *
 * @param needsKey false for a command that only looks at a window or sends it keys
 */
function environment(root: string, needsKey = true): Record<string, string> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key && needsKey) throw new Error('ANTHROPIC_API_KEY is not set.')
  return {
    HOME: join(root, 'home'),
    PATH: [join(root, 'bin'), '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
    TERM: 'xterm-256color',
    SHELL: '/bin/bash',
    LANG: 'C.UTF-8',
    ...(key ? { ANTHROPIC_API_KEY: key } : {}),
  }
}

async function run(command: string[], options: { env?: Record<string, string>; cwd?: string } = {}) {
  const child = Bun.spawn(command, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? (process.env as Record<string, string>),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code: await child.exited, out, err }
}

/** The folder of the demo that is set up, for the environment of what it starts. Empty before a setup. */
let demoRoot = ''

/** Runs tmux on the demo's own server, without the person's tmux settings, in the demo's environment. */
const tmux = (args: string[], needsKey = false) =>
  run(
    ['tmux', '-L', SOCKET, '-f', '/dev/null', ...args],
    demoRoot ? { env: environment(demoRoot, needsKey) } : { env: { PATH: '/usr/local/bin:/usr/bin:/bin' } },
  )

/** What a window shows, as text. */
async function pane(session: string): Promise<string> {
  return (await tmux(['capture-pane', '-p', '-t', session])).out
}

async function press(session: string, ...keys: string[]): Promise<void> {
  for (const key of keys) {
    await tmux(['send-keys', '-t', session, key])
    await sleep(120)
  }
}

/** Types text a character at a time, at about the pace of a person who knows what to type. */
async function type(session: string, text: string, pace = 55): Promise<void> {
  let at = 0
  for (const character of text) {
    await tmux(['send-keys', '-t', session, '-l', '--', character])
    // A steady hand with a little unevenness, the same every time.
    await sleep(pace + ((at++ * 37) % 30))
  }
}

async function waitFor(
  session: string,
  ready: (text: string) => boolean,
  seconds: number,
  what: string,
): Promise<string> {
  const until = Date.now() + seconds * 1000
  for (;;) {
    const text = await pane(session)
    if (ready(text)) return text
    if (Date.now() > until) throw new Error(`Waited ${seconds} s for ${what}, and it did not come.`)
    await sleep(200)
  }
}

/**
 * A window's text for a person to read while working out the warm-up. A line
 * about a key is not shown at all: Claude Code draws a masked form of it.
 */
function shown(text: string, secret: Private): string {
  // A line that mentions a key is shown only when the key is known here and no piece of it is in the line.
  const body = secret.key.replace(/^sk-ant-[a-z0-9]+-/i, '')
  const holdsKey = (line: string) => {
    if (/sk-/i.test(line)) return true
    if (!/key/i.test(line)) return false
    if (!secret.key) return true
    for (let at = 0; at + 4 <= body.length; at++) if (line.includes(body.slice(at, at + 4))) return true
    return false
  }
  return text
    .split('\n')
    .map((line) => (holdsKey(line) ? '[a line about the key, not shown]' : line))
    .map((line) => {
      let safe = line
      for (const folder of secret.folders) safe = safe.split(folder).join('[a folder]')
      return safe.split(secret.user).join('[user]')
    })
    .join('\n')
    .trimEnd()
}

// ---------------------------------------------------------------- the steps

/** Builds the program and the made-up world, and starts the demo's tmux server. */
async function setup(): Promise<State> {
  await clean()
  for (const name of ['tmux', 'asciinema', 'agg']) tool(name)
  const claude = Bun.which('claude')
  if (!claude) throw new Error('Claude Code is not installed: there is no claude on the PATH.')
  say('Building the program…')
  const built = await run(['bun', 'run', 'build'])
  if (built.code !== 0) throw new Error(`The build failed.\n${built.err}`)

  const root = mkdtempSync(join(tmpdir(), 'mclaude-demo-'))
  const secret = secrets(root)
  if ([secret.user, secret.host].some((name) => name.length >= 3 && root.includes(name))) {
    rmSync(root, { recursive: true, force: true })
    throw new Error(
      'The temporary folder names the user or the machine. Set TMPDIR to a folder whose path names nobody.',
    )
  }
  const home = join(root, 'home')
  mkdirSync(join(root, 'bin'), { recursive: true })
  mkdirSync(join(root, 'takes'), { recursive: true })
  copyFileSync(join(ROOT, 'dist/mclaude'), join(root, 'bin/mclaude'))
  // The Claude Code of this machine, under a path that names nobody.
  symlinkSync(realpathSync(claude), join(root, 'bin/claude'))
  // The first screen names its version, and the picture beside the recording has to name the same.
  const told = await run([join(root, 'bin/claude'), '--version'], { env: environment(root, false) })
  const version = /\d+\.\d+\.\d+/.exec(told.out)?.[0] ?? ''
  if (version !== CLAUDE_CODE) {
    rmSync(root, { recursive: true, force: true })
    throw new Error(
      `This machine has Claude Code ${version || '(unknown)'}, and the picture beside the recording says ${CLAUDE_CODE}. Change CLAUDE_CODE in scripts/demo/frame.ts, run bun run screenshots, and record again.`,
    )
  }
  writeWorld(home)
  // asciinema sets a marker on a key, and says nothing on the desktop about it.
  mkdirSync(join(home, '.config/asciinema'), { recursive: true })
  writeFileSync(
    join(home, '.config/asciinema/config.toml'),
    ['[session]', 'add_marker_key = "^]"', '', '[notifications]', 'enabled = false', ''].join('\n'),
  )
  const state: State = { root, spent: 0, takes: 0 }
  saveState(state)
  demoRoot = root
  // The server holds the environment that every window of the demo gets, the key with it.
  await tmux(['new-session', '-d', '-s', 'idle', '-x', '80', '-y', '24', 'sleep 86400'], true)
  // Claude Code asks for this in tmux, and says so in its window when it is off.
  await tmux(['set-option', '-g', 'focus-events', 'on'])
  say('The demo is set up in a throwaway folder under the temporary folder.')
  return state
}

/** Opens a window of the demo's size with a plain shell in the folder the session will run in. */
async function shell(state: State, session: string, command: string): Promise<void> {
  await tmux(['kill-session', '-t', session])
  await tmux([
    'new-session',
    '-d',
    '-s',
    session,
    '-x',
    String(SIZE.columns),
    '-y',
    String(SIZE.rows),
    '-c',
    join(state.root, 'home/work/importer'),
    command,
  ], true)
  // The window's text comes without the space after the prompt.
  await waitFor(session, (text) => text.trimEnd().endsWith('$'), 20, 'the shell prompt')
}

const PLAIN_SHELL = 'bash --norc --noprofile'
/** What the window shows once Claude Code waits for a question, with Metaclaude's row under the prompt. */
const isReady = (text: string) => /Metaclaude · instance work · (\d+|nothing) attached/.test(text)
const isWorking = (text: string) => text.includes('esc to interrupt')

/** What Claude Code asks once in a new folder, and the keys that answer it. */
const QUESTIONS: { name: string; asks: RegExp; keys: string[] }[] = [
  // The key in the environment: the default answer is no, and yes is the row above it.
  { name: 'the key', asks: /Do you want to use this API key/i, keys: ['Up', 'Enter'] },
  { name: 'the text style', asks: /Choose the text style|Let's get started/i, keys: ['Enter'] },
  // The pointer starts on "No, exit". Yes is the row under it.
  {
    name: 'trust in the folder',
    asks: /Is this a project you created or one you trust|Yes, I trust this folder/i,
    keys: ['Down', 'Enter'],
  },

  { name: 'a notice', asks: /Press Enter to continue/i, keys: ['Enter'] },
]

/**
 * Starts the session once, unrecorded, and answers what Claude Code asks only
 * once: its first-run questions, the trust in the folder, and the key in the
 * environment, whose question shows a masked form of the key. A second start
 * then has to ask nothing, or the warm-up has failed.
 */
async function warmup(state: State): Promise<void> {
  const secret = secrets(state.root)
  for (const round of ['first', 'second']) {
    await shell(state, 'warm', PLAIN_SHELL)
    await type('warm', 'mclaude work', 20)
    await press('warm', 'Enter')
    const answered: string[] = []
    const until = Date.now() + 120_000
    for (;;) {
      const text = await pane('warm')
      if (isReady(text)) break
      const question = QUESTIONS.find((item) => item.asks.test(text))
      if (question) {
        if (round === 'second') {
          throw new Error(`Claude Code still asks about ${question.name} on a second start.`)
        }
        answered.push(question.name)
        await press('warm', ...question.keys)
        await sleep(1200)
        continue
      }
      if (Date.now() > until) {
        throw new Error(
          `The session did not get ready. The window shows:\n${shown(text, secret)}`,
        )
      }
      await sleep(400)
    }
    say(
      round === 'first'
        ? `Warm-up: answered ${answered.length > 0 ? answered.join(', ') : 'nothing'}.`
        : 'Warm-up: a second start asks nothing.',
    )
    state.spent += await leave('warm', 'shell')
    saveState(state)
  }
}

/**
 * Asks the session what it cost and leaves it, then leaves what it came from:
 * a shell, or the first screen. Returns the cost in dollars.
 */
async function leave(session: string, from: 'shell' | 'screen' = 'screen'): Promise<number> {
  await type(session, '/cost', 20)
  await press(session, 'Enter')
  await sleep(1500)
  // Claude Code opens a panel with the session's estimated cost.
  const cost = /(?:Estimated|Total) cost:\s+\$([0-9.]+)/.exec(await pane(session))
  await press(session, 'Escape')
  await type(session, '/exit', 20)
  await press(session, 'Enter')
  await sleep(2500)
  if (from === 'shell') {
    await type(session, 'exit', 20)
    await press(session, 'Enter')
  } else {
    // The first screen is back. Esc leaves it.
    await press(session, 'Escape')
  }
  await sleep(1000)
  await tmux(['kill-session', '-t', session])
  return cost ? Number(cost[1]) : 0
}

interface Take {
  number: number
  /** The recording as it is shown, or null when the take was deleted. */
  cast: string | null
  seconds: number
  /** Why it was deleted, as kinds of things and never the things. */
  held: string[]
  /** What the window showed when the answer was complete. */
  screen: string
  answered: boolean
}

/**
 * Records one take, on the screens: the first screen, the library, a search,
 * "New session with this attached", the instance, and then the question and
 * its answer in Claude Code. Nothing is typed at a shell: what is recorded is
 * `mclaude` itself, from the moment its first screen is up.
 */
async function take(state: State): Promise<Take> {
  const number = ++state.takes
  saveState(state)
  const raw = join(state.root, 'takes', `take-${number}.raw.cast`)
  const session = 'take'
  const secret = secrets(state.root)
  // The world as it was made: without the sessions of the warm-up and of earlier takes.
  forgetSessions(join(state.root, 'home'))
  // It starts in the home folder, so that the folder Claude Code opens in is seen to be the conversation's.
  await tmux(['kill-session', '-t', session])
  await tmux([
    'new-session',
    '-d',
    '-s',
    session,
    '-x',
    String(SIZE.columns),
    '-y',
    String(SIZE.rows),
    '-c',
    join(state.root, 'home'),
    `${tool('asciinema')} rec --overwrite -c mclaude ${raw}`,
  ], true)
  const mark = () => press(session, MARKER_KEY)
  /** Waits until the window shows something and has stopped changing. */
  const settled = async (ready: (text: string) => boolean, what: string) => {
    let last = ''
    let still = 0
    const until = Date.now() + 60_000
    while (still < 3) {
      const text = await pane(session)
      still = ready(text) && text === last ? still + 1 : 0
      last = text
      if (Date.now() > until) throw new Error(`Waited a minute for ${what}, and it did not come.`)
      await sleep(200)
    }
    return last
  }
  /** How long each screen stays, so that it can be read. */
  const READ = 1500

  // 1. The first screen, already open: the recording starts here.
  await settled(
    (text) => text.includes('Choose an instance') && text.includes('pinned for every session'),
    'the first screen',
  )
  await mark()
  await sleep(READ)

  // 2. The library, and a few words that were said in the long conversation.
  await press(session, 'l')
  await settled((text) => text.includes('Metaclaude library') && text.includes('Pinned for every session'), 'the library')
  await sleep(READ)
  await type(session, SEARCH, 90)
  await settled(
    (text) => text.includes('work › Conversations') && text.includes('personal › Conversations'),
    'the results',
  )
  await sleep(READ)

  // 3. What can be done with that conversation, and the pointer on the new session.
  await press(session, 'Enter')
  await settled((text) => text.includes('New session with this attached'), 'the list of actions')
  await sleep(1000)
  await press(session, 'Down')
  await sleep(1000)
  await press(session, 'Enter')

  // 4. Which instance: its own.
  await settled((text) => text.includes('Choose the instance to start it in'), 'the question')
  await sleep(READ)
  await press(session, 'Enter')
  await mark()

  // 5. Claude Code, in the folder the conversation ran in, with the row that says what is attached.
  await waitFor(session, (text) => isReady(text) && /attached/.test(text), 60, 'the session')
  await sleep(400)
  await mark()
  await sleep(READ)

  // 6. A question only the old conversation can answer.
  await type(session, QUESTION, 42)
  await sleep(450)
  await press(session, 'Enter')
  await mark()
  await waitFor(session, isWorking, 30, 'Claude Code to start on the question')
  // The answer is complete when Claude Code has stopped working and the window has stopped changing.
  let last = ''
  let still = 0
  const until = Date.now() + 180_000
  while (still < 8) {
    const text = await pane(session)
    still = !isWorking(text) && text === last ? still + 1 : 0
    last = text
    if (Date.now() > until) throw new Error('The answer did not finish in three minutes.')
    await sleep(250)
  }
  await mark()
  const screen = last
  await sleep(600)
  state.spent += await leave(session)
  saveState(state)
  await sleep(500)

  const recorded = parseCast(readFileSync(raw, 'utf8'))
  const complete = markerCount(recorded) === 5
  const edited = complete ? shorten(recorded, WAITS) : recorded
  // The take is searched whole, and again as it is shown.
  const held = [...new Set([...leaks(recorded, secret), ...leaks(edited, secret)])]
  // The row names what is attached: it has to be the long conversation. And the last frame has to hold
  // the question, the whole answer and where it came from.
  const holds = lastFrameHolds(screen)
  const answered =
    /attached: .*3f2a91c4/.test(screen) && holds.question && holds.answer && holds.source
  if (held.length > 0 || !complete) {
    rmSync(raw, { force: true })
    return {
      number,
      cast: null,
      seconds: 0,
      held: held.length > 0 ? held : ['a recording without its five markers'],
      screen: '',
      answered,
    }
  }
  const cast = join(state.root, 'takes', `take-${number}.cast`)
  writeFileSync(cast, writeCast(edited))
  rmSync(raw, { force: true })
  return { number, cast, seconds: duration(edited), held: [], screen, answered }
}

function report(result: Take): void {
  if (!result.cast) {
    say(`Take ${result.number}: deleted. It held ${result.held.join(' and ')}.`)
    return
  }
  say(
    `Take ${result.number}: ${result.seconds.toFixed(1)} s before the last frame is held. ` +
      `${result.answered ? 'The last frame holds the question, the whole answer and its source.' : 'The last frame does not hold all three: the question, the whole answer and its source.'}`,
  )
  say('--- what the window showed at the end ---')
  say(result.screen.trimEnd())
  say('---')
}

/** Draws a take as `docs/demo.gif`, and keeps the take beside the state so it can be drawn again. */
async function render(state: State, cast: string): Promise<void> {
  const secret = secrets(state.root)
  const held = leaks(parseCast(readFileSync(cast, 'utf8')), secret)
  if (held.length > 0) throw new Error(`That take holds ${held.join(' and ')}. It is not drawn.`)
  const kept = join(dirname(STATE), 'take.cast')
  if (resolve(cast) !== kept) copyFileSync(cast, kept)
  const drawn = await run([
    tool('agg'),
    // The size and the font are the frame's: the first screen beside the recording is drawn to them.
    '--text-font-family',
    FONT_FAMILY,
    '--font-size',
    String(FONT_SIZE),
    '--line-height',
    String(LINE_HEIGHT),
    '--theme',
    THEME,
    '--fps-cap',
    process.env.DEMO_FPS ?? '15',
    '--idle-time-limit',
    '3',
    // The answer is held for three seconds before the loop starts again.
    '--last-frame-duration',
    '3',
    kept,
    GIF,
  ])
  if (drawn.code !== 0) {
    throw new Error(`agg failed. It draws with the font ${FONT_FAMILY}, which has to be installed.\n${drawn.err}`)
  }
  const bytes = readFileSync(GIF)
  const [width, height] = [bytes.readUInt16LE(6), bytes.readUInt16LE(8)]
  if (width !== PIXELS.width || height !== PIXELS.height) {
    throw new Error(
      `agg drew ${width} by ${height} pixels, and the frame in scripts/demo/frame.ts says ${PIXELS.width} by ${PIXELS.height}. The picture beside the recording would not match it.`,
    )
  }
  say(`Wrote docs/demo.gif: ${width} by ${height} pixels, ${(bytes.length / 1_000_000).toFixed(2)} MB.`)
}

/**
 * Ends the demo's tmux server and deletes its folder. The instance in it goes
 * too: when Claude Code was told to use the key, it wrote the end of the key
 * into that instance's own state file.
 */
async function clean(): Promise<void> {
  await tmux(['kill-server'])
  demoRoot = ''
  if (!existsSync(STATE)) return
  const { root } = JSON.parse(readFileSync(STATE, 'utf8')) as State
  // Only a folder this script made is deleted.
  if (/[\\/]mclaude-demo-[A-Za-z0-9]+$/.test(root)) rmSync(root, { recursive: true, force: true })
  rmSync(STATE, { force: true })
}

if (import.meta.main) {
  const option = (name: string) => {
    const at = process.argv.indexOf(name)
    return at === -1 ? undefined : process.argv[at + 1]
  }
  // `--takes 3` is an option and its value: neither is the step.
  const words = process.argv.slice(2)
  const [step = 'all', ...rest] = words.filter(
    (word, at) => !word.startsWith('--') && words[at - 1] !== '--takes',
  )
  try {
    if (step === 'all') {
      const state = await setup()
      try {
        await warmup(state)
        const most = Math.max(1, Math.min(10, Number(option('--takes') ?? 3)))
        let good: Take | undefined
        for (let turn = 0; turn < most && !good; turn++) {
          const result = await take(state)
          report(result)
          if (result.cast && result.answered) good = result
        }
        if (!good?.cast) throw new Error('No take came out right. Nothing was written.')
        await render(state, good.cast)
        say(`The model requests cost $${state.spent.toFixed(4)}, as Claude Code reported it.`)
      } finally {
        await clean()
      }
    } else if (step === 'setup') {
      await setup()
    } else if (step === 'warmup') {
      await warmup(loadState())
    } else if (step === 'take') {
      const state = loadState()
      report(await take(state))
      say(`Spent so far: $${loadState().spent.toFixed(4)}.`)
    } else if (step === 'render') {
      const state = loadState()
      await render(state, join(state.root, 'takes', `take-${rest[0] ?? state.takes}.cast`))
    } else if (step === 'again') {
      // Draws the take that was kept once more, with other settings, and no request.
      await render({ root: tmpdir(), spent: 0, takes: 0 }, join(dirname(STATE), 'take.cast'))
    } else if (step === 'clean') {
      await clean()
    } else if (step === 'open') {
      // A window of the demo's size that runs a command in a folder under the made-up home.
      const state = loadState()
      const [session = 'look', folder = '', ...command] = rest
      await tmux(['kill-session', '-t', session])
      await tmux([
        'new-session',
        '-d',
        '-s',
        session,
        '-x',
        String(SIZE.columns),
        '-y',
        String(SIZE.rows),
        '-c',
        join(state.root, 'home', folder),
        command.join(' ') || 'mclaude',
      ])
    } else if (step === 'peek') {
      const state = loadState()
      console.log(shown(await pane(rest[0] ?? 'warm'), secrets(state.root)))
    } else if (step === 'press') {
      await press(rest[0] ?? 'warm', ...rest.slice(1))
    } else {
      throw new Error(`There is no step "${step}".`)
    }
  } catch (error) {
    say(`demo: ${(error as Error).message}`)
    process.exit(1)
  }
}

