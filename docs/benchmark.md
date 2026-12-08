# Does it work, and what does it cost?

[Back to the README](../README.md)

Two fair questions about attaching a conversation: does Claude really use it, and is that cheaper than the alternatives? The tests in this repository prove what is handed to a session. Whether a model then uses it can only be measured with real sessions, so there is a benchmark for that.

It builds a made-up library of six long conversations. Each has a name that says nothing, and each holds one decision that was first made one way and later changed. It then starts real Claude Code sessions through `mclaude`, one question each, and checks the answer against the decision as it ended.

<!-- bench:start -->
Measured on 2026-12-07 with Claude Code 2.1.337, on `haiku` and `sonnet`. Each question was asked 3 times, each time in a session of its own: 86 sessions, 72 of 72 questions answered correctly, $1.34 in all. Every number comes from the usage Claude Code reports for the session.

**What attaching adds to every request.** An attached conversation is one line in the session, not its text. Tokens in the session before anything is asked:

| A session starts with | `haiku` | `sonnet` |
| :-- | --: | --: |
| Claude Code alone, without Metaclaude | 18,295 | 17,472 |
| Metaclaude, nothing attached | +114 | +114 |
| one memory file attached (6 short lines) | +230 | +230 |
| one skill attached | +46 | +46 |
| **one conversation attached** | **+332** | **+331** |
| six conversations attached | +936 | +942 |
| the same one conversation pasted in whole | +17,175 | +17,175 |

The first row is a count, the others are what is added: Metaclaude to Claude Code alone, and each attachment to Metaclaude with nothing attached. The conversation in this test has 110 questions and answers. Most of what attaching it costs is the one-time explanation of how to search: each further conversation adds about 121 tokens.

**Does the session know what is attached?**

| Asked | `haiku` right | cost | `sonnet` right | cost |
| :-- | --: | --: | --: | --: |
| A decision made in an attached conversation | 3 of 3 | $0.0028 | 3 of 3 | $0.0255 |
| The same, with the conversation pasted in whole | 3 of 3 | $0.0014 | 3 of 3 | $0.0386 |
| A rule in an attached memory file | 3 of 3 | $0.0005 | 3 of 3 | $0.0090 |
| A task an attached skill is for | 3 of 3 | $0.0012 | 3 of 3 | $0.0158 |

Asking about an attached conversation starts a search agent, which reads the conversation in a context of its own and answers in a few lines. The session's own context grew by 1,662 tokens on average. One lookup cost 2.1 times on `haiku` and 0.7 times on `sonnet` what the same answer cost with the conversation pasted. A pasted conversation then stays in the session's context for every later request, and six can be attached where six would not fit. The question about the memory file was answered without a single tool call, and the skill was called in 6 of 6 sessions.

**Does "use for" send the search to the right conversation?** Six conversations were attached, each with a name that says nothing, such as "Monday sync". Three questions, each about one of them, were asked with and without a few words of "use for" on every conversation.

| Model | "Use for" | Right | Conversations searched, of 6 | Cost per question | Wait |
| :-- | --: | --: | --: | --: | --: |
| `haiku` | with | 9 of 9 | 1.0 | $0.0028 | 15 s |
|  | without | 9 of 9 | 6.0 | $0.0078 | 28 s |
| `sonnet` | with | 9 of 9 | 1.0 | $0.0267 | 15 s |
|  | without | 9 of 9 | 6.0 | $0.0567 | 24 s |

On `haiku`, with "use for" the session searched the one right conversation and no other in 9 of 9 sessions. Without it, it had only the names to go by and searched 6.0 of the six on average, at 2.8 times the cost and 1.9 times the wait.
On `sonnet`, with "use for" the session searched the one right conversation and no other in 9 of 9 sessions. Without it, it had only the names to go by and searched 6.0 of the six on average, at 2.1 times the cost and 1.6 times the wait.

A question that nothing attached is about started a search in 0 of 12 sessions.
<!-- bench:end -->

**How to read this.** It is a small benchmark: a handful of questions, each asked a few times, over synthetic conversations in English. The conversations have names that say nothing, which is the case "use for" is for: with telling names it matters less. Token counts are exact. Costs are at each model's price on that day, and cost and time move from run to run.

**Run it yourself.** One pass on the smallest model costs about five cents:

```sh
export ANTHROPIC_API_KEY=...                  # used from the environment, stored nowhere
bun run bench                                 # one pass on haiku, into bench/results.json
bun run bench -- --model sonnet --repeat 3    # another model, each question three times
bun run bench:report -- --write               # puts the tables above into this file
```

Everything it keeps is under `.dev/bench/`: its own instances, its own Metaclaude folder, its own home. The sessions themselves run in an empty temporary folder, so no project's instructions reach them. The code is in `scripts/bench/`, and the raw results are in [`bench/results.json`](../bench/results.json).
