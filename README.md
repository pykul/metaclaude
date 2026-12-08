<p align="center">
  <img src="docs/icon.svg" alt="The Metaclaude mark, as the terminal shows it: an M built from blocks, in a band of orange, a band of pink and a band of violet" width="96">
</p>

<h1 align="center">Metaclaude</h1>

<p align="center">
  <b>Short sessions. All the context you need.</b>
</p>

<p align="center">
  Attach any conversation, memory file or skill to any Claude Code session, from any of your accounts.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/benchmark.md">Benchmark</a> ·
  <a href="docs/guide.md">Guide</a>
</p>

<p align="center">
  <a href="docs/demo.gif"><img src="docs/demo.gif" alt="A recording of Metaclaude with a real Claude Code session, in 28 seconds. Waits are shortened. 1. Metaclaude's first screen lists two accounts, work and personal. 2. The library opens and the words &quot;empty files&quot; are typed. The results show a conversation of the work account, &quot;Nightly import job fails on empty files&quot;, and one of the personal account. 3. Enter on the first opens the list of what can be done with it, and &quot;New session with this attached&quot; is chosen. 4. Metaclaude asks which account to start it in, and work, the conversation's own, is chosen. 5. Claude Code opens in the folder that conversation ran in, and the row under the prompt says that two things are attached: a pinned memory file and that conversation. 6. The question &quot;What did we decide about empty files in the nightly import, and why? Two sentences.&quot; is typed. A search agent looks into the conversation in the background, and the answer comes: skip empty files, log each one and report the count, and fail the run only when every file of a night is empty, because the partner sends an empty file on days with no orders. The answer says that it comes from that conversation, and names it. The last frame holds the question, the whole answer and where it came from." width="360"></a>
  <a href="docs/first-screen.svg"><img src="docs/first-screen.svg" alt="The first screen of Metaclaude, which the command mclaude opens. It lists two accounts to choose from, work and personal, each with its login and its folder. Under them are the library, with one item pinned for every session, and the rows that add an account or find the ones already on the machine." width="360"></a>
</p>
<p align="center"><sub>Left: a new session, started with an old one attached. Recorded from a real session. Right: what <code>mclaude</code> opens.</sub></p>

You know the session. You have been in it for days, and you two have been through a lot together. It knows the codebase, the decisions and the dead ends, and it feels like the only one that understands what you are talking about. It has also compacted twice, so all it has left of its first days is a summary. [Anthropic's own guide](https://claude.com/blog/using-claude-code-session-management-and-1m-context) would have you start fresh with each new task. You keep this one open anyway, because a new session would know none of it.

Metaclaude lets you close it. It makes Claude Code fluid: what one session worked out, any other can use. You work in short, fresh sessions, and each one has the context it needs.

Run `mclaude`, find the session you cannot let go of, and choose "New session with this attached".

- **Start fresh without starting over.** The new session looks things up in the old one when a question calls for it, and says where each answer came from.
- **The whole conversation, not what survived compaction.** A lookup searches every turn, back to the first one.
- **Attach, do not paste.** <!-- bench:cost:start -->An attached conversation costs about 330 tokens of context. Pasted in, the same one costs about 17,000.<!-- bench:cost:end -->
- **Every kind of context moves.** Conversations, memory files, skills and summaries. Attach one for this session, or pin it for every session.
- **Across accounts too.** Work and personal sit side by side on one screen, each with its own login, and a session in one can use what you worked out in the other.
- **No mess.** No symlinks, no background jobs, nothing installed into your Claude Code folders. Plain `claude` keeps working in each of them.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/pykul/metaclaude/main/scripts/install.sh | sh
mclaude
```

One program, for macOS and Linux, checked against the checksum of its release. It uses the Claude Code you already have, 2.1.323 or later, and installs nothing else. The first run finds the Claude Code folders on your machine and asks which ones to use.

> **Status:** early. Developed and tested on Linux. The macOS builds have not been run yet.

<details>
<summary>Other ways to install</summary>

**Only the plugin.** Inside Claude Code, in one account:

```
/plugin install mclaude --marketplace pykul/metaclaude
```

Plain `claude` in that account then has `/mclaude`, with that account's own library. It needs the `mclaude` program from the command above. Your other accounts, the clean environment and incognito need the launcher. [More about the plugin](docs/guide.md#only-the-plugin)

**From source,** with [Bun](https://bun.sh):

```sh
git clone https://github.com/pykul/metaclaude && cd metaclaude
bun install && bun run build      # writes dist/mclaude
```

</details>

To remove it: `mclaude uninstall`.

## Quick start

```sh
mclaude
```

1. **Open the library** with `l`. It holds the memory files, skills and conversations of all your accounts.
2. **Find the session you cannot let go of.** Type a few words that were said in it.
3. **Press Enter on it and choose "New session with this attached".** Metaclaude asks which account to start it in, and Claude Code opens in the folder that conversation ran in.

Then ask the new session something only the old one knew:

```
> How many retry attempts did we settle on for the flaky CI tests, and with what base delay?

  You settled on 7 retry attempts with a 250 ms base delay, doubling each time. That
  was decided on 2026-11-02 in the "Monday sync" conversation (0b000001). This replaced
  an earlier setting of 3 attempts at 100 ms. You said 3 wasn't enough, and the later
  decision dropped it. ...
```

That exchange is from the [benchmark](docs/benchmark.md), where the conversation was one of six attached.

Inside any session, `/mclaude` opens the same library. Press Enter on anything to attach it to this session, or to pin it for every session:

<p align="center">
  <img src="docs/attach.svg" alt="The Metaclaude library inside a session of the personal account. At the top, what is attached: a pinned memory file and a conversation, both from the work account. Below, the tree of the work account, and on one of its conversations the list of what can be done with it: read it, attach it to this session, pin it for every session, summarize it or archive it. The pointer is on attaching it to this session." width="720">
</p>
<p align="center"><sub>A session in the personal account, with a memory file and a conversation from the work account attached. Enter on a conversation offers to attach it, pin it or summarize it.</sub></p>

A long conversation can also be summarized from that list, and the summary attached in its place.

<details>
<summary>The same from the shell</summary>

The moves above are also commands:

```sh
mclaude sessions                                         # recent sessions across your accounts, with their short IDs
mclaude work --attach 3f2a                               # a new session in "work", with that conversation attached
mclaude pin 3f2a --use-for "how we fixed the importer"   # every session can look it up from now on
mclaude summarize 3f2a                                   # a short summary, to attach in its place
```

Apart from Metaclaude's own flags, such as `--attach`, everything after an account's name goes to `claude` unchanged, so `mclaude work --model opus "explain this repo"` does what you expect. [The guide](docs/guide.md#commands) has every command.

</details>

## The alternatives

| When one session holds what you need | What it costs |
| :-- | :-- |
| Stay in it | Every request carries the whole session, and each compaction turns more of it into a summary |
| Paste it into a new session | The whole conversation in your context, on every request after |
| Write a handoff note by hand | Your time, and whatever you left out |
| Attach it | One line in your context, and a lookup when a question calls for it |

A lookup is not free. [The benchmark](docs/benchmark.md) has what one costs in tokens, money and seconds.

## Measured

<!-- bench:summary:start -->
- **An attached conversation costs a session about 330 tokens.** Pasted in, the same conversation costs about 17,180.
- **72 of 72 questions** about attached conversations, memory files and skills were answered correctly, on `haiku` and `sonnet`.
- **A few words of "use for" send the search to the right conversation.** With them a session searched 1.0 of six attached conversations, and without them 6.0.

Measured on 2026-12-07 with Claude Code 2.1.337. [The benchmark](docs/benchmark.md) has every table, and says what it does not show.
<!-- bench:summary:end -->

## How it works

- **A conversation is a pointer, not a paste.** The session holds one line for it. When a question calls for it, a read-only search agent reads the conversation in a context of its own and returns a few lines with the source and the date.
- **The search reaches all of it.** The copy it searches holds every turn, and the agent prefers the original turns to a compaction's summary. Later turns win over earlier ones, so a decision that was changed comes back as it ended.
- **Everything else arrives as copies.** Metaclaude reads the memory files, skills and summaries you chose and hands the session copies, from a folder that is removed once the session has ended.
- **An account is a Claude Code config folder.** Metaclaude calls it an instance. A session in it is the `claude` you already have, started in that folder the way `CLAUDE_CONFIG_DIR` does by hand, in a clean environment, so a key exported in your shell never quietly replaces an account's login.
- **Nothing runs in the background.** Metaclaude does something only when you start a session or ask for it.

[How it works](docs/how-it-works.md) has the whole path, from the command you type to the answer.

## What it leaves alone

- **Your Claude Code folders.** Metaclaude writes nothing into one, links nothing into one and installs nothing into one. One exception, when you ask for it: a conversation you choose to keep from an incognito session is moved into its account's folder.
- **Your logins.** It never stores, logs or prints a key, a token or a login.
- **The line between accounts.** A session never gets another account's folder or its login. It reads copies of what you chose and nothing else, and an account you mark as isolated shares nothing at all.

[Privacy and safety](docs/guide.md#privacy-and-safety) has the rest, with the two small traces that Claude Code itself leaves. `mclaude uninstall` removes Metaclaude's own folder, the program, and the data folder Claude Code kept for the plugin in each account. It does not touch logins, settings or conversations.

## Docs

- [Guide](docs/guide.md): the first screen, the library and its keys, accounts and the clean environment, incognito, every command
- [How it works](docs/how-it-works.md): what a session is handed, how a lookup runs, and what is kept where
- [Benchmark](docs/benchmark.md): what attaching costs, and whether a session really uses what is attached
- [Limits](docs/limits.md): what it does not do
- [Questions](docs/questions.md): how it differs from agent view, an account switcher and a memory plugin
- [Contributing](CONTRIBUTING.md): building it, its tests, and the documents the design rests on

## License

[Apache 2.0](LICENSE). Metaclaude is an independent project and is not affiliated with Anthropic.
