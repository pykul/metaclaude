// The benchmark: does a session really know what is attached to it, does
// "use for" steer it to the right conversation, and what does it all cost in
// tokens? It starts real Claude Code sessions through mclaude, one question
// each, against the made-up library of `library.ts`, and writes what happened
// to `bench/results.json`. `report.ts` turns that file into the tables in the
// README.
//
// It makes model requests, so it costs money: about twenty short ones on the
// smallest model by default, and more with `--repeat`, which asks each
// question that many times. It needs ANTHROPIC_API_KEY in the environment
// and uses nothing else of the machine: its instances, its mclaude folders
// and its home are all under `.dev/bench/`. The results of one model replace
// that model's earlier ones in the file, and leave the other models' alone.
//
// usage: bun scripts/bench/run.ts [--model haiku] [--repeat 1] [--parallel 3]
//                                 [--only <case id>]... [--max-usd 3]

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { savePins } from '../../src/assets/pins.ts'
import { addInstance, emptyConfig, saveConfig } from '../../src/instances/config.ts'
import { writeSearchCopy } from '../../src/transcript/index.ts'
import {
  CONVERSATIONS,
  type Conversation,
  EXCHANGES,
  MEMORY,
  SKILL,
  UNRELATED,
  writeLibrary,
} from './library.ts'

const ROOT = resolve(import.meta.dir, '../..')
const BENCH = join(ROOT, '.dev/bench')
const HOME = join(BENCH, 'home')
const LIBRARY = join(BENCH, 'library')
/**
 * The name of the instance that holds the made-up library. It is not
 * `library`, which is a word of mclaude's command line and so a name no
 * instance can take. The model reads the name in each line of the list of
 * conversations, so it is one short word.
 */
export const SOURCE = 'shared'
const RUNNER = join(BENCH, 'runner')
// The folder the sessions run in: outside every repository, so that no project's
// instructions reach them. A session inside this repository would be handed its
// CLAUDE.md. It is made when a run starts, so that importing this file makes nothing.
let WORK = ''
const RESULTS = join(ROOT, 'bench/results.json')

interface Pin {
  asset: string
  useFor: string
}

export interface Case {
  id: string
  group: 'context' | 'answers' | 'use-for'
  what: string
  pins: Pin[]
  prompt: string
  /** Puts this text in front of the prompt: a whole conversation, pasted. */
  paste?: string
  expect: RegExp[]
  /** The conversation a search should go to, when one should be searched. */
  target?: string
  /** True when nothing should be searched at all. */
  quiet?: boolean
  /** Starts `claude` itself, without mclaude, to measure what mclaude adds. */
  plain?: boolean
}

export interface Result {
  id: string
  /** Which asking of the question this was, from 1. */
  run: number
  group: Case['group']
  what: string
  attached: number
  ok: boolean
  /** The start of the answer, for a person to check. */
  answer: string
  /** The conversations that were searched, by key. */
  searched: string[]
  /** Every tool the session called itself, in order. */
  tools: string[]
  /** Tokens in the session's context at its first request. */
  context: number
  /** Tokens in the session's context at its last request. */
  contextAfter: number
  /** Every token billed for the run, the search agent's included. */
  tokens: number
  usd: number
  seconds: number
}

/** An answer without the paths and the user name of the machine it was given on. */
export function scrubbed(text: string): string {
  let clean = text
  for (const [found, shown] of [
    [ROOT, '<repository>'],
    [WORK || tmpdir(), '<work folder>'],
    [homedir(), '<home>'],
    [userInfo().username, '<user>'],
  ] as const) {
    if (found.length > 2) clean = clean.replaceAll(found, shown)
  }
  return clean
}

const asset = (conversation: Conversation) => `${SOURCE}/transcript/${conversation.sessionId}`
const pinned = (conversations: readonly Conversation[], withUseFor: boolean): Pin[] =>
  conversations.map((conversation) => ({
    asset: asset(conversation),
    useFor: withUseFor ? conversation.useFor : '',
  }))
const one = (key: string) => CONVERSATIONS.find((item) => item.key === key) as Conversation

const OK = 'Reply with the single word OK.'

function cases(pasted: string): Case[] {
  const ci = one('ci')
  const asked = [one('ci'), one('billing'), one('auth')]
  return [
    // What an attachment adds to a session's context before anything is asked.
    {
      id: 'context-plain',
      group: 'context',
      what: 'Claude Code without mclaude',
      pins: [],
      prompt: OK,
      expect: [/OK/],
      plain: true,
    },
    { id: 'context-nothing', group: 'context', what: 'mclaude, nothing attached', pins: [], prompt: OK, expect: [/OK/] },
    {
      id: 'context-memory',
      group: 'context',
      what: 'One memory file',
      pins: [{ asset: `${SOURCE}/memory/${MEMORY.name}`, useFor: '' }],
      prompt: OK,
      expect: [/OK/],
    },
    {
      id: 'context-skill',
      group: 'context',
      what: 'One skill',
      pins: [{ asset: `${SOURCE}/skill/${SKILL.name}`, useFor: '' }],
      prompt: OK,
      expect: [/OK/],
    },
    {
      id: 'context-conversation',
      group: 'context',
      what: 'One conversation, attached',
      pins: pinned([ci], true),
      prompt: OK,
      expect: [/OK/],
    },
    {
      id: 'context-six',
      group: 'context',
      what: 'Six conversations, attached',
      pins: pinned(CONVERSATIONS, true),
      prompt: OK,
      expect: [/OK/],
    },
    {
      id: 'context-pasted',
      group: 'context',
      what: 'The same one conversation, pasted whole',
      pins: [],
      prompt: OK,
      paste: pasted,
      expect: [/OK/],
    },

    // Does the session answer from what is attached, and at what cost?
    {
      id: 'answer-attached',
      group: 'answers',
      what: 'A question about one attached conversation',
      pins: pinned([ci], true),
      prompt: ci.question,
      expect: ci.expect,
      target: ci.key,
    },
    {
      id: 'answer-pasted',
      group: 'answers',
      what: 'The same question, with the conversation pasted whole',
      pins: [],
      prompt: ci.question,
      paste: pasted,
      expect: ci.expect,
    },
    {
      id: 'answer-memory',
      group: 'answers',
      what: 'A question about an attached memory file',
      pins: [{ asset: `${SOURCE}/memory/${MEMORY.name}`, useFor: '' }],
      prompt: MEMORY.question,
      expect: MEMORY.expect,
      quiet: true,
    },
    {
      id: 'answer-skill',
      group: 'answers',
      what: 'A task an attached skill is for',
      pins: [{ asset: `${SOURCE}/skill/${SKILL.name}`, useFor: '' }],
      prompt: SKILL.prompt,
      expect: SKILL.expect,
    },

    // Six conversations with names that say nothing. Does "use for" send the search to the right one?
    ...asked.flatMap((conversation): Case[] =>
      [true, false].map((withUseFor) => ({
        id: `usefor-${conversation.key}-${withUseFor ? 'with' : 'without'}`,
        group: 'use-for' as const,
        what: `${conversation.key}: ${withUseFor ? 'with' : 'without'} "use for"`,
        pins: pinned(CONVERSATIONS, withUseFor),
        prompt: conversation.question,
        expect: conversation.expect,
        target: conversation.key,
      })),
    ),
    ...[true, false].map(
      (withUseFor): Case => ({
        id: `usefor-unrelated-${withUseFor ? 'with' : 'without'}`,
        group: 'use-for',
        what: `a question nothing attached is about: ${withUseFor ? 'with' : 'without'} "use for"`,
        pins: pinned(CONVERSATIONS, withUseFor),
        prompt: UNRELATED.question,
        expect: UNRELATED.expect,
        quiet: true,
      }),
    ),
  ]
}

interface Usage {
  input_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  output_tokens?: number
}

const contextOf = (usage: Usage | undefined) =>
  (usage?.input_tokens ?? 0) +
  (usage?.cache_creation_input_tokens ?? 0) +
  (usage?.cache_read_input_tokens ?? 0)

/** Reads what one run printed as `--output-format stream-json`. */
export function readRun(
  output: string,
  test: Case,
): Omit<Result, 'seconds' | 'attached' | 'run'> {
  let answer = ''
  let usd = 0
  let tokens = 0
  let context = 0
  let contextAfter = 0
  const tools: string[] = []
  const searched = new Set<string>()
  for (const line of output.split('\n')) {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (event.type === 'assistant' && !event.parent_tool_use_id) {
      // The session itself, not an agent it started.
      const message = event.message as { content?: unknown[]; usage?: Usage } | undefined
      const size = contextOf(message?.usage)
      if (size > 0) {
        if (context === 0) context = size
        contextAfter = size
      }
      for (const block of message?.content ?? []) {
        const part = block as { type?: string; name?: string; input?: unknown }
        if (part.type !== 'tool_use' || !part.name) continue
        tools.push(part.name)
        const said = JSON.stringify(part.input ?? {})
        for (const conversation of CONVERSATIONS) {
          if (said.includes(conversation.sessionId)) searched.add(conversation.key)
        }
      }
    }
    if (event.type === 'result') {
      answer = typeof event.result === 'string' ? event.result : ''
      usd = typeof event.total_cost_usd === 'number' ? event.total_cost_usd : 0
      for (const model of Object.values((event.modelUsage ?? {}) as Record<string, Record<string, number>>)) {
        tokens +=
          (model.inputTokens ?? 0) +
          (model.outputTokens ?? 0) +
          (model.cacheReadInputTokens ?? 0) +
          (model.cacheCreationInputTokens ?? 0)
      }
    }
  }
  return {
    id: test.id,
    group: test.group,
    what: test.what,
    ok: test.expect.every((pattern) => pattern.test(answer)),
    answer: scrubbed(answer).replace(/\s+/g, ' ').trim().slice(0, 600),
    searched: [...searched],
    tools,
    context,
    contextAfter,
    tokens,
    usd,
  }
}

/** Each worker has an mclaude folder of its own, because what is pinned differs from run to run. */
const homeOf = (worker: number) => join(BENCH, `mclaude-${worker}`)

function setUp(workers: number): void {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set.')
  writeLibrary(LIBRARY)
  WORK = mkdtempSync(join(tmpdir(), 'mclaude-bench-'))
  for (const folder of [HOME, RUNNER]) mkdirSync(folder, { recursive: true })
  for (let worker = 0; worker < workers; worker++) {
    const home = homeOf(worker)
    rmSync(home, { recursive: true, force: true })
    let config = emptyConfig()
    config = addInstance(
      config,
      { name: SOURCE, configDir: LIBRARY, env: {}, passEnv: [], defaultFlags: [] },
      home,
    )
    // The runner takes the key from the shell at each launch. It is stored nowhere.
    config = addInstance(
      config,
      { name: 'runner', configDir: RUNNER, env: {}, passEnv: ['ANTHROPIC_API_KEY'], defaultFlags: [] },
      home,
    )
    saveConfig(home, config)
  }
}

async function run(test: Case, model: string, turn: number, worker: number): Promise<Result> {
  const home = homeOf(worker)
  savePins(
    home,
    test.pins.map((pin) => {
      const [instance, kind, ...name] = pin.asset.split('/')
      return {
        asset: { instance: instance as string, kind: kind as never, name: name.join('/') },
        useFor: pin.useFor,
        addedAt: '2026-12-06T00:00:00.000Z',
      }
    }),
  )
  const prompt = test.paste
    ? `Here is an earlier conversation of mine:\n\n${test.paste}\n\nEnd of the conversation.\n\n${test.prompt}`
    : test.prompt
  const started = Date.now()
  const flags = ['-p', `--model=${model}`, '--output-format=stream-json', '--verbose']
  const env = {
    HOME,
    PATH: process.env.PATH ?? '',
    TERM: 'xterm-256color',
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? '',
  }
  const child = Bun.spawn(
    test.plain
      ? ['claude', ...flags]
      : [process.execPath, join(ROOT, 'src/cli.ts'), 'runner', ...flags],
    {
      cwd: WORK,
      env: test.plain ? { ...env, CLAUDE_CONFIG_DIR: RUNNER } : { ...env, MCLAUDE_HOME: home },
      // The prompt goes in on standard input, so that a pasted conversation fits.
      stdin: Buffer.from(prompt),
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  const output = await new Response(child.stdout).text()
  await child.exited
  return {
    ...readRun(output, test),
    run: turn,
    attached: test.pins.length,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  }
}

/** What one model did: every session of every case. */
export interface ModelRun {
  model: string
  /** How many times each question was asked. */
  repeat: number
  usd: number
  results: Result[]
}

export interface Report {
  claudeCode: string
  ranAt: string
  conversation: { exchanges: number; pastedCharacters: number }
  /** One entry for each model, in the order they were first run. */
  runs: ModelRun[]
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const option = (name: string) => {
    const at = args.indexOf(name)
    return at === -1 ? undefined : args[at + 1]
  }
  const model = option('--model') ?? 'haiku'
  const repeat = Math.max(1, Number(option('--repeat') ?? 1))
  const workers = Math.max(1, Number(option('--parallel') ?? 3))
  const maxUsd = Number(option('--max-usd') ?? 3)
  const only = args.flatMap((arg, index) => (arg === '--only' ? [args[index + 1] as string] : []))

  setUp(workers)
  // The conversation as a person would paste it: the same readable text mclaude searches.
  const ci = one('ci')
  const copy = join(BENCH, 'pasted.md')
  rmSync(copy, { force: true })
  await writeSearchCopy(
    join(LIBRARY, 'projects', `-home-user-work-${ci.project}`, `${ci.sessionId}.jsonl`),
    copy,
    { sessionId: ci.sessionId, label: ci.title, instance: SOURCE },
  )
  const pasted = readFileSync(copy, 'utf8')

  // What a session starts with is the same every time, so it is measured once. A question is asked `repeat` times.
  const queue = cases(pasted)
    .filter((test) => only.length === 0 || only.includes(test.id))
    .flatMap((test) =>
      Array.from({ length: test.group === 'context' ? 1 : repeat }, (_, index) => ({
        test,
        turn: index + 1,
      })),
    )
  const results: Result[] = []
  let spent = 0
  let next = 0
  await Promise.all(
    Array.from({ length: workers }, async (_, worker) => {
      for (let at = next++; at < queue.length; at = next++) {
        if (spent > maxUsd) return
        const { test, turn } = queue[at] as (typeof queue)[number]
        const result = await run(test, model, turn, worker)
        spent += result.usd
        results[at] = result
        console.error(
          `${result.ok ? 'ok  ' : 'FAIL'} ${`${result.id} #${turn}`.padEnd(31)} context ${String(result.context).padStart(6)}  billed ${String(result.tokens).padStart(7)}  $${result.usd.toFixed(4)}  ${result.seconds}s  searched [${result.searched.join(', ')}]`,
        )
      }
    }),
  )
  if (spent > maxUsd) console.error(`Stopped: $${spent.toFixed(2)} spent, over the limit of $${maxUsd}.`)

  const done: ModelRun = {
    model,
    repeat,
    usd: Math.round(spent * 10000) / 10000,
    results: results.filter(Boolean),
  }
  if (only.length > 0) {
    console.log(JSON.stringify(done, null, 2))
  } else {
    // A model that was run before is replaced. The others stay.
    let earlier: ModelRun[] = []
    try {
      earlier = (JSON.parse(readFileSync(RESULTS, 'utf8')) as Report).runs ?? []
    } catch {
      // The first run.
    }
    const report: Report = {
      claudeCode: Bun.spawnSync(['claude', '--version']).stdout.toString().trim(),
      ranAt: new Date().toISOString().slice(0, 10),
      conversation: { exchanges: EXCHANGES, pastedCharacters: pasted.length },
      runs: earlier.some((run) => run.model === model)
        ? earlier.map((run) => (run.model === model ? done : run))
        : [...earlier, done],
    }
    mkdirSync(dirname(RESULTS), { recursive: true })
    writeFileSync(RESULTS, `${JSON.stringify(report, null, 2)}\n`)
    console.error(`Wrote ${RESULTS}. Spent $${spent.toFixed(4)} on ${done.results.length} sessions.`)
  }
  // The key was only ever in the environment. Nothing of the runs is kept but the results.
  if (existsSync(copy)) rmSync(copy)
  if (WORK) rmSync(WORK, { recursive: true, force: true })
}

if (import.meta.main) await main()
