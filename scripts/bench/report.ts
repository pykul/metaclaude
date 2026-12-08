// Turns `bench/results.json` into the benchmark's page, `docs/benchmark.md`,
// and into what the README says of it: a few lines under "Measured", and one
// sentence near the top. With `--write` it puts each between its two marks. A
// test fails when any of them disagrees with the results.
//
// Every sentence it writes is worked out from the results, so it cannot say
// more than was measured.
//
// usage: bun scripts/bench/report.ts [--write]

import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ModelRun, Report, Result } from './run.ts'

const ROOT = resolve(import.meta.dir, '../..')
export const RESULTS = join(ROOT, 'bench/results.json')
export const README = join(ROOT, 'README.md')
/** The page with every table. */
export const PAGE = join(ROOT, 'docs/benchmark.md')
export const START = '<!-- bench:start -->'
export const END = '<!-- bench:end -->'
/** The marks around the README's few lines. */
export const SUMMARY_START = '<!-- bench:summary:start -->'
export const SUMMARY_END = '<!-- bench:summary:end -->'
/** The marks around the one sentence near the README's top. They stand inside a line. */
export const COST_START = '<!-- bench:cost:start -->'
export const COST_END = '<!-- bench:cost:end -->'

/** The three conversations the "use for" questions are about, by key. */
const ASKED = ['ci', 'billing', 'auth']

const count = (n: number) => Math.round(n).toLocaleString('en-US')
const plus = (n: number) => `+${count(n)}`
const usd = (n: number) => `$${n.toFixed(4)}`
const mean = (list: readonly number[]) =>
  list.reduce((sum, value) => sum + value, 0) / Math.max(1, list.length)
const table = (head: string[], rows: string[][]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map((_, index) => (index === 0 ? ':--' : '--:')).join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n')
const list = (words: readonly string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** The sessions of one case, and of several. */
const of = (run: ModelRun, ...ids: string[]): Result[] =>
  run.results.filter((result) => ids.includes(result.id))
const right = (results: readonly Result[]) =>
  `${results.filter((result) => result.ok).length} of ${results.length}`

/** The benchmark section as Markdown. */
export function render(report: Report): string {
  const runs = report.runs
  const models = runs.map((run) => `\`${run.model}\``)
  const all = runs.flatMap((run) => run.results)
  const asked = all.filter((result) => result.group !== 'context')
  const repeat = Math.max(...runs.map((run) => run.repeat))
  const spent = runs.reduce((sum, run) => sum + run.usd, 0)
  const version = report.claudeCode.replace(/ .*/, '')

  // What a session starts with. It is the same every time, so it was measured once for each model.
  const start = (run: ModelRun, id: string) => of(run, id)[0]?.context ?? 0
  const added = (run: ModelRun, id: string) => start(run, id) - start(run, 'context-nothing')
  const context = table(
    ['A session starts with', ...models],
    [
      ['Claude Code alone, without Metaclaude', ...runs.map((run) => count(start(run, 'context-plain')))],
      [
        'Metaclaude, nothing attached',
        ...runs.map((run) => plus(start(run, 'context-nothing') - start(run, 'context-plain'))),
      ],
      ['one memory file attached (6 short lines)', ...runs.map((run) => plus(added(run, 'context-memory')))],
      ['one skill attached', ...runs.map((run) => plus(added(run, 'context-skill')))],
      [
        '**one conversation attached**',
        ...runs.map((run) => `**${plus(added(run, 'context-conversation'))}**`),
      ],
      ['six conversations attached', ...runs.map((run) => plus(added(run, 'context-six')))],
      [
        'the same one conversation pasted in whole',
        ...runs.map((run) => plus(added(run, 'context-pasted'))),
      ],
    ],
  )
  const first = runs[0] as ModelRun
  const perMore = (added(first, 'context-six') - added(first, 'context-conversation')) / 5

  const answers = table(
    ['Asked', ...runs.flatMap((run) => [`\`${run.model}\` right`, 'cost'])],
    [
      ['A decision made in an attached conversation', 'answer-attached'],
      ['The same, with the conversation pasted in whole', 'answer-pasted'],
      ['A rule in an attached memory file', 'answer-memory'],
      ['A task an attached skill is for', 'answer-skill'],
    ].map(([what, id]) => [
      what as string,
      ...runs.flatMap((run) => {
        const sessions = of(run, id as string)
        return [right(sessions), usd(mean(sessions.map((result) => result.usd)))]
      }),
    ]),
  )
  const grew = mean(
    runs.flatMap((run) => of(run, 'answer-attached')).map((result) => result.contextAfter - result.context),
  )
  // What one lookup cost, against the same answer from the conversation pasted in whole.
  const against = runs.map((run) => {
    const cost = (id: string) => mean(of(run, id).map((result) => result.usd))
    return `${(cost('answer-attached') / cost('answer-pasted')).toFixed(1)} times on \`${run.model}\``
  })
  const lookups = `One lookup cost ${list(against)} what the same answer cost with the conversation pasted.`
  const memoryTools = runs.flatMap((run) => of(run, 'answer-memory')).filter((result) => result.tools.length > 0)
  const skillCalls = runs.flatMap((run) => of(run, 'answer-skill'))

  const sessionsOf = (run: ModelRun, mode: string) =>
    of(run, ...ASKED.map((key) => `usefor-${key}-${mode}`))
  const onlyTheRightOne = (results: readonly Result[]) =>
    results.filter((result) => {
      const key = result.id.split('-')[1]
      return result.searched.length === 1 && result.searched[0] === key
    }).length
  const useFor = table(
    ['Model', '"Use for"', 'Right', 'Conversations searched, of 6', 'Cost per question', 'Wait'],
    runs.flatMap((run) =>
      ['with', 'without'].map((mode) => {
        const sessions = sessionsOf(run, mode)
        return [
          mode === 'with' ? `\`${run.model}\`` : '',
          mode,
          right(sessions),
          mean(sessions.map((result) => result.searched.length)).toFixed(1),
          usd(mean(sessions.map((result) => result.usd))),
          `${mean(sessions.map((result) => result.seconds)).toFixed(0)} s`,
        ]
      }),
    ),
  )
  const steering = runs.map((run) => {
    const withIt = sessionsOf(run, 'with')
    const without = sessionsOf(run, 'without')
    const times = (pick: (result: Result) => number) =>
      (mean(without.map(pick)) / mean(withIt.map(pick))).toFixed(1)
    return `On \`${run.model}\`, with "use for" the session searched the one right conversation and no other in ${onlyTheRightOne(withIt)} of ${withIt.length} sessions. Without it, it had only the names to go by and searched ${mean(without.map((result) => result.searched.length)).toFixed(1)} of the six on average, at ${times((result) => result.usd)} times the cost and ${times((result) => result.seconds)} times the wait.`
  })
  const unrelated = runs.flatMap((run) => of(run, 'usefor-unrelated-with', 'usefor-unrelated-without'))
  const searchedAnyway = unrelated.filter((result) => result.searched.length > 0).length

  return [
    `Measured on ${report.ranAt} with Claude Code ${version}, on ${list(models)}. Each question was asked ${repeat === 1 ? 'once' : `${repeat} times`}, each time in a session of its own: ${all.length} sessions, ${right(asked)} questions answered correctly, $${spent.toFixed(2)} in all. Every number comes from the usage Claude Code reports for the session.`,
    '',
    '**What attaching adds to every request.** An attached conversation is one line in the session, not its text. Tokens in the session before anything is asked:',
    '',
    context,
    '',
    `The first row is a count, the others are what is added: Metaclaude to Claude Code alone, and each attachment to Metaclaude with nothing attached. The conversation in this test has ${report.conversation.exchanges} questions and answers. Most of what attaching it costs is the one-time explanation of how to search: each further conversation adds about ${count(perMore)} tokens.`,
    '',
    '**Does the session know what is attached?**',
    '',
    answers,
    '',
    `Asking about an attached conversation starts a search agent, which reads the conversation in a context of its own and answers in a few lines. The session's own context grew by ${count(grew)} tokens on average. ${lookups} A pasted conversation then stays in the session's context for every later request, and six can be attached where six would not fit. The question about the memory file was answered ${memoryTools.length === 0 ? 'without a single tool call' : `with a tool call in ${memoryTools.length} sessions`}, and the skill was called in ${skillCalls.filter((result) => result.tools.includes('Skill')).length} of ${skillCalls.length} sessions.`,
    '',
    '**Does "use for" send the search to the right conversation?** Six conversations were attached, each with a name that says nothing, such as "Monday sync". Three questions, each about one of them, were asked with and without a few words of "use for" on every conversation.',
    '',
    useFor,
    '',
    ...steering,
    '',
    `A question that nothing attached is about started a search in ${searchedAnyway} of ${unrelated.length} sessions.`,
  ].join('\n')
}

/** What one case adds to a session's context, over Metaclaude with nothing attached: the mean of the models. */
function added(report: Report, id: string): number {
  const start = (run: ModelRun, which: string) => of(run, which)[0]?.context ?? 0
  return mean(report.runs.map((run) => start(run, id) - start(run, 'context-nothing')))
}

/**
 * The README's one sentence near its top: what attaching costs, against
 * pasting. The pasted number is rounded to the thousand, because the sentence
 * is read in passing. The lines under "Measured" have it to the ten.
 */
export function cost(report: Report): string {
  const attached = count(Math.round(added(report, 'context-conversation') / 10) * 10)
  const pasted = count(Math.round(added(report, 'context-pasted') / 1000) * 1000)
  return `An attached conversation costs about ${attached} tokens of context. Pasted in, the same one costs about ${pasted}.`
}

/**
 * The README's few lines: what a person wants to know before they install.
 * Each number is worked out from the results, like the page's.
 */
export function summary(report: Report): string {
  const runs = report.runs
  // To the nearest ten: the models differ by a token or two.
  const about = (id: string) => count(Math.round(added(report, id) / 10) * 10)
  const asked = runs.flatMap((run) => run.results).filter((result) => result.group !== 'context')
  const searched = (mode: string) =>
    runs.map((run) =>
      mean(
        of(run, ...ASKED.map((key) => `usefor-${key}-${mode}`)).map(
          (result) => result.searched.length,
        ),
      ),
    )
  const span = (values: readonly number[]) => {
    const low = Math.min(...values).toFixed(1)
    const high = Math.max(...values).toFixed(1)
    return low === high ? low : `${low} to ${high}`
  }
  return [
    `- **An attached conversation costs a session about ${about('context-conversation')} tokens.** Pasted in, the same conversation costs about ${about('context-pasted')}.`,
    `- **${right(asked)} questions** about attached conversations, memory files and skills were answered correctly, on ${list(runs.map((run) => `\`${run.model}\``))}.`,
    `- **A few words of "use for" send the search to the right conversation.** With them a session searched ${span(searched('with'))} of six attached conversations, and without them ${span(searched('without'))}.`,
    '',
    `Measured on ${report.ranAt} with Claude Code ${report.claudeCode.replace(/ .*/, '')}. [The benchmark](docs/benchmark.md) has every table, and says what it does not show.`,
  ].join('\n')
}

/** A file with what stands between two marks replaced by `section`. */
export function withSection(text: string, section: string, start = START, end = END): string {
  const from = text.indexOf(start)
  const to = text.indexOf(end)
  if (from === -1 || to === -1) throw new Error(`The file needs ${start} and ${end}.`)
  return `${text.slice(0, from + start.length)}\n${section}\n${text.slice(to)}`
}

/** The same for marks that stand inside a line: `words` goes between them with no line break. */
export function withWords(text: string, words: string, start: string, end: string): string {
  const from = text.indexOf(start)
  const to = text.indexOf(end)
  if (from === -1 || to === -1) throw new Error(`The file needs ${start} and ${end}.`)
  return `${text.slice(0, from + start.length)}${words}${text.slice(to)}`
}

/** The README with both of its measured parts as the results have them. */
export function withMeasured(readme: string, report: Report): string {
  return withWords(
    withSection(readme, summary(report), SUMMARY_START, SUMMARY_END),
    cost(report),
    COST_START,
    COST_END,
  )
}

if (import.meta.main) {
  const report = JSON.parse(readFileSync(RESULTS, 'utf8')) as Report
  if (process.argv.includes('--write')) {
    writeFileSync(PAGE, withSection(readFileSync(PAGE, 'utf8'), render(report)))
    writeFileSync(README, withMeasured(readFileSync(README, 'utf8'), report))
    console.error('docs/benchmark.md and README.md updated.')
  } else {
    console.log(render(report))
    console.log(`\n--- in the README ---\n\n${cost(report)}\n\n${summary(report)}`)
  }
}
