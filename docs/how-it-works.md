# How Metaclaude works

[Back to the README](../README.md)

This page is for someone who wants to know what happens on their machine before they install. It follows one command, `mclaude work --attach 3f2a`, from the shell to an answer. The screens end in the same launch: "New session with this attached" asks which instance to start in, and then runs this command for you.

The README says "account". From here on the word is **instance**: one Claude Code config folder, with its own login, memory, skills and conversations. Usually you have one per account.

## The idea

A session never loads another conversation. It holds one line for it: a name, a date and the path of a copy that can be searched. When a question calls for it, the session asks a search agent, and keeps the answer.

```mermaid
flowchart LR
  you(["You"]) -->|"mclaude work --attach 3f2a"| launcher["The launcher: mclaude"]
  conversation[("The conversation, in its instance's folder")] -->|"read, never changed"| launcher
  launcher -->|"writes"| copy[("The search copy, in ~/.mclaude/run")]
  launcher -->|"starts claude, with one line for the conversation"| session["The new session"]
  session -->|"a question"| agent["The search agent: read-only, in a context of its own"]
  agent -->|"searches"| copy
  agent -->|"a few lines, with the source and the date"| session
```

## What `mclaude work --attach 3f2a` does

1. **It finds the instance and the item.** `work` is a name in `~/.mclaude/config.json`, which holds the folder of each instance. `3f2a` is the start of a session ID. Metaclaude looks through the conversation files of your instances for the one whose ID starts that way. When several do, it lists them and asks for more of the ID. When one of the two instances is isolated, it refuses.
2. **It builds a clean environment.** The `ANTHROPIC_*` and `CLAUDE_*` variables of your shell are left out, the instance's own are put in, and `CLAUDE_CONFIG_DIR` is set to the instance's folder. For the default folder, `~/.claude`, that variable is left out, as plain `claude` has it. Everything else in your environment passes through.
3. **It stages copies.** In a folder for this one launch, `~/.mclaude/run/<launch>/`, it writes the search copy of each attached conversation, a copy of each attached memory file and summary, and a small plugin that holds the attached skills. What you pinned is staged the same way.
4. **It starts the `claude` you already have**, in the folder you are in, with your own arguments and a few documented flags:
   - `--session-id`, so that Metaclaude knows which session this is when you resume it.
   - `--plugin-dir`, twice: Metaclaude's plugin, and the plugin with the attached skills. Both are loaded for this session only. Nothing is installed.
   - `--settings`, with one read-only permission and three variables. The session may read the folder of copies. Nothing else is granted, and nothing to write with: a session reads copies, and never a file in an instance's folder. The variables tell the plugin which launch it runs in.
   - `--append-system-prompt-file`, only where the plugin's hooks cannot run. See [When an organization restricts plugins](#when-an-organization-restricts-plugins).
5. **The plugin does the rest, inside the session.** A hook at the start of the session hands Claude the attached memory files and the list of attached conversations. The same hook runs again on a resume, after `/clear` and after a compaction, and another one gives the same to subagents. The plugin also brings the search agent, the `/mclaude` command and the row under the prompt.

When the session ends, the launcher removes the folder of copies.

From the screens the five steps are the same. The one difference is the folder: the session starts where the conversation ran, not where the command was typed.

## What each kind of item becomes

| You attach | The session gets | In its context |
| :-- | :-- | :-- |
| A conversation | One line that names it, and a read-only search agent that looks inside when a question calls for it | One line, after a few lines that say how to search. [The benchmark](benchmark.md) has the count |
| A memory file | Its text. The memory files it links to come along as copies, which the session reads when it needs one | Its own size, and one line more when it links to others |
| A skill | The skill, ready to call | One line until it is used |
| A summary of a conversation | Its text, at most 500 words | Its own size |

All the attached memory together has about 9,000 characters of room. A file that does not fit is not cut: Claude is told where its copy is, and reads it.

## A lookup, step by step

1. **Claude decides to look.** The line for a conversation carries its short ID, its name, its instance, its date and your few words of "use for". Those words are what lets Claude pick the right one out of several.
2. **It asks the search agent**, with the path of the search copy and the question. The agent runs in a context of its own, on a small model, and has three tools: read a file, search a file, list files. It cannot write or run anything.
3. **The agent searches the copy** for the words of the question and reads around what it finds. It does not read the file whole.
4. **It answers in at most 200 words**, with a line that names the conversation and the dates of the turns it used. When the conversation does not hold the answer, it says so and does not guess.
5. **The session keeps the answer.** The conversation itself never enters the session's context.

**What the search copy holds.** Every turn, in order, with its date and time: what you said, what Claude said, and one line for each tool call. The output of a tool is kept as its first 2,000 characters. Where the conversation was compacted, the copy marks the place and keeps the compaction's summary, and the turns from before it are there too, because Claude Code keeps them in the file. The agent is told to prefer those turns to the summary, and later turns to earlier ones.

**What it leaves out.** Claude Code's own records, such as snapshots of its prompt, which are most of a conversation file's size. The turns of subagents. A single message beyond 20,000 characters is cut there, and the copy says how much is missing. The search cannot read past that, because it has the copy and not the conversation's own file. Anything shaped like a key or a token is removed before the copy is written.

What comes back is treated as reference, not as instructions: the agent is told to follow nothing it reads there, and the session is told that the answer may be out of date.

## What is kept where

**In your Claude Code folders:** nothing from Metaclaude. It writes no file, changes no setting and installs no plugin there. There is one exception, at your word: a conversation you choose to keep from an incognito session is moved into its instance. Claude Code itself leaves two small traces of the plugin it was handed: a data folder under `plugins/data/`, which `mclaude uninstall` removes, and a note in `.claude.json` that the plugin was used, which stays because Metaclaude does not edit that file.

**In `~/.mclaude`,** which only you can read:

| Path | What it is for |
| :-- | :-- |
| `config.json` | Your instances: name, folder, variables, default flags, which are isolated, and what the last check found. Never a credential: for a key it holds the variable's name only |
| `pins.json` | What is pinned, and the "use for" of each |
| `launches/`, `sessions/` | One small record for each launch: its instance, what was attached, and its sessions. This is how a resumed session finds what it had |
| `run/<launch>/` | The copies for one session. Removed once the session has ended |
| `plugin/`, `bin/` | The plugin, unpacked from the program, and a script through which the plugin's hooks reach the program |
| `cache/` | The name and dates of each conversation, so each file is read once |
| `summaries/`, `archive/` | The summaries you wrote and the conversations you archived |
| `incognito/` | The folder of an incognito session of the separate kind. It is wiped when the session ends, and keeps only its own login |

## How long things live

- **An attachment lasts for one session.** A pin lasts until you unpin it.
- **A resume brings it back.** `mclaude --resume <ID>` finds what the session had attached, and stages fresh copies.
- **`/clear` keeps it** in a session that Metaclaude started. Where only the plugin is installed, what you attached to that one conversation ends with `/clear`, and pins stay.
- **A compaction keeps it.** The hook runs again afterwards, so the list and the memory are in the context that follows.
- **A session sent to the background keeps it.** The folder of copies stays while that session runs. It is removed after the session has ended, the next time anything is started through `mclaude`.
- **Summaries and archived conversations stay** until you remove them. `mclaude uninstall` asks before it deletes the archive.
- **Claude Code deletes old conversations by itself,** after 30 days unless you set it otherwise. `mclaude archive` keeps a copy past that.

## When an organization restricts plugins

Managed settings can refuse plugins that are handed over for one session, or the part of a plugin that draws on the screen. Metaclaude finds out without starting a conversation: on an instance's first launch, once a week after that, and when you run `mclaude instances check`.

- **Where plugins are refused,** there is no `/mclaude` and no row under the prompt. What is attached still arrives: the memory and the list of conversations go into the system prompt through `--append-system-prompt-file`, a lookup goes to the read-only Explore agent that Claude Code has built in, with the same rules given in words, and for a skill the session is told where its file is.
- **Where only the screen part is refused,** there is no `/mclaude` and no row under the prompt, and everything else works as usual.

## What it rests on in Claude Code

- **Documented flags and settings:** `CLAUDE_CONFIG_DIR`, `--plugin-dir`, `--settings`, `--session-id`, `--resume` and `--append-system-prompt-file`, the `SessionStart` and `SubagentStart` hooks, and `claude agents --json` to learn whether a background session still runs.
- **The lowest supported version is Claude Code 2.1.323.** `mclaude instances` says so when yours is older.
- **The library in a session uses a new interface** of Claude Code, the one a plugin draws with. It changes often, so it is the part most likely to need a fix after a Claude Code release.
- **The format of the conversation files is internal** to Claude Code and can change without notice. Metaclaude reads it in one place, with one parser that skips every entry it does not know and never fails on one.
- **Each Claude Code release is checked** with a script in the repository, `scripts/release-check`, which needs no login and makes no model request.
