# Using Metaclaude

[Back to the README](../README.md)

Metaclaude is a launcher and a library. The launcher starts Claude Code in any of your instances, each with its own login. The library is everything those instances hold that a session can use: memory files, skills, conversations and summaries. Any of it can be attached to any session, so a session can stay short and still have the context it needs. `mclaude` is its command: you run it where you would run `claude`.

## Five words

- **Instance:** one Claude Code config folder, with its own login, memory, skills and history. Usually one per account.
- **Library:** everything your instances hold that a session can use.
- **Attach** gives one session an item from the library. **Pin** gives it to every session from now on.
- **Session and conversation:** a session is Claude Code while it runs. A conversation is what it leaves behind.
- **Incognito:** a session that starts empty and keeps nothing unless you say so.

## A fresh session, with the old one attached

This is the move Metaclaude is for. You leave a long session, and start a short one that can still ask it things.

**On the screens.** Run `mclaude`. On the first screen, `l` opens the library. Find the conversation by a few words that were said in it, press Enter on it and choose "New session with this attached". Or open an instance, choose "Resume a session", and press `→` on a session: Enter there resumes it, and `→` offers the new session. Either way one question follows:

<p align="center">
  <img src="start.svg" alt="The question before a new session with a conversation attached: the conversation, the folder the session starts in, and the instances to start it in, the conversation's own first" width="860">
</p>

The session starts in the folder the conversation ran in, as a resume does. When that folder is gone, it starts in the folder you ran `mclaude` in, and the question says so. Only instances that share with the conversation's own are offered.

Then ask the new session something only the old one knew. This exchange is from the [benchmark](benchmark.md), where the conversation was one of six attached:

```
> How many retry attempts did we settle on for the flaky CI tests, and with what base delay?

  You settled on 7 retry attempts with a 250 ms base delay, doubling each time. That
  was decided on 2026-11-02 in the "Monday sync" conversation (0b000001). This replaced
  an earlier setting of 3 attempts at 100 ms. You said 3 wasn't enough, and the later
  decision dropped it. ...
```

**From the shell,** the same move is one command:

```sh
mclaude sessions               # recent sessions across instances, with their short IDs
mclaude work --attach 3f2a     # a new session in "work", with that conversation attached
```

The start of an ID is enough, from four characters on. The session starts in the folder you typed the command in.

**From inside a session,** type `/mclaude` to open the library, find the conversation by something that was said in it, press Enter and choose "Attach to this session". It asks for a few words on what the conversation is good for. Without opening the library: `/mclaude attach 3f2a how we fixed the importer`.

What every session should know, you pin. A long conversation can also be summarized, and the summary attached in its place. Both are in the list that Enter opens on a conversation, and both are commands:

```sh
mclaude pin 3f2a --use-for "how we fixed the importer"   # attached in every session from now on
mclaude summarize 3f2a                                   # a summary of at most 500 words
mclaude --resume 3f2a                                    # or go back into the old session, from any folder
```

[How it works](how-it-works.md) follows the launch that all of these end in, from the command to the answer.

## The first screen and a session

```sh
mclaude                # the first screen: your instances, the library, and adding instances
mclaude work           # start Claude Code in the instance "work"
```

`mclaude` with nothing after it opens the first screen, and that screen is home. Like Claude Code, it takes the whole terminal window, and `Esc` gives the terminal back as it was:

<p align="center">
  <img src="home.svg" alt="The first screen of Metaclaude: three instances to choose from, numbered, then the library with the number of pins, then the rows for adding, finding and sharing instances" width="860">
</p>

The screen has three groups: your instances, numbered, then **Library**, then **Instances**. Choose an instance first, with Enter or its number. Its page says what you can do there:

<p align="center">
  <img src="instance.svg" alt="The page of the instance work: a new session, resume a session, an incognito session, and Manage" width="860">
</p>

- **New session** starts Claude Code in that instance, with its own login.
- **Resume a session** lists the instance's sessions, newest first. Type a few words that were said in one to find it. Enter goes back into it, in the folder it ran in. `→` on a session offers a new session with it attached instead.
- **Incognito session** starts empty: nothing pinned and no memory. Either nothing is saved at all, with the instance's own login, or you are asked when you leave whether to keep the conversation.
- **Manage** renames the instance, makes it the default, changes its default flags, or removes it from Metaclaude.
- **Leaving a session** with `/exit` brings you back to the first screen. `Esc` there returns to the shell.
- **Library** on the first screen says how many items are pinned for every session. `l` opens the library, and `p` opens it to pin: there Enter on an item pins it, or unpins it.
- **Instances** on the first screen holds what is about no one instance, each row with a letter: a new instance (`n`), find the ones on this machine (`f`), and sharing (`s`).
- **A Claude Code folder you made yourself** is pointed out on the first screen the next time it opens, and `f` adds it.

Everything after the instance name goes to `claude` unchanged:

```sh
mclaude work --model opus "explain this repo"
mclaude work auth login
```

## Only the plugin

You can also install Metaclaude's plugin in one instance and keep starting Claude Code as you do:

```
/plugin install mclaude --marketplace pykul/metaclaude
```

Plain `claude` in that instance then has `/mclaude` and the row under the prompt. The library there holds that instance's own memory files, skills and conversations, and you attach and pin as in any session. It needs the `mclaude` program on the machine, and `/mclaude` gives the install command when it is missing.

What it does not have needs the launcher: the items of your other instances, the clean environment, incognito and the first screen. A session that you start with `mclaude` in the same instance has all of it, whether the plugin is installed there or not.

To remove the plugin: `/plugin uninstall mclaude@metaclaude`.

## Attach, do not paste

Attaching hands a session a pointer and the means to follow it, not the content. What that means depends on what you attach:

| You attach | The session gets | Cost in its context |
| :-- | :-- | :-- |
| A conversation | One line that names it, and a read-only search agent that looks inside when a question calls for it | About 330 tokens for the first, about 120 for each more |
| A memory file | Its text. The memory files it links to come along as copies, which the session reads when it needs one | Its own size, and one line more when it links to others |
| A skill | The skill, ready to call | One line until it is used |
| A summary of a conversation | Its text, at most 500 words | Its own size |

A few words of **"use for"** on a conversation tell Claude what it is good for, such as `how we fixed the importer`. They are what lets Claude pick the right conversation out of several without opening the others.

**Pinned** means attached in every session from now on. Otherwise an attachment lasts for one session, and comes back when that session is resumed.

**A memory file that links to others brings them.** The index of a project's memory, `MEMORY.md`, is a list of links to the files with the detail. Attach the index and the session gets its text, and is told where copies of the linked files are, so it reads one when it needs it. Only memory files of the same instance come along, from the folder of the attached file or under it.

When Claude does look inside a conversation, a small search agent reads it in a context of its own and returns a few lines with the source and the date. Later turns of a conversation win over earlier ones, so a decision that was changed comes back as it ended. Your session never carries the conversation.

## The library

`/mclaude` in a session, or `l` on the first screen, opens the same library. It takes the whole window.

<p align="center">
  <img src="library.svg" alt="The Metaclaude library: what is attached to this session at the top, then a tree of the instances with their memory files, skills and conversations, by project" width="860">
</p>

**Type to search.** Any text you type searches the names, IDs and content of memory files, skills, conversations and summaries in every instance, ignoring case. Each result shows the words around the match.

<p align="center">
  <img src="search.svg" alt="Searching by typing: results from every instance with the words around each match" width="860">
</p>

**The right arrow reads.** A conversation opens as who said what and when. Typing there finds inside it. Enter opens the list of what can be done with an item, with "Read it" first.

<p align="center">
  <img src="reader.svg" alt="Reading a conversation, with the text that was searched for highlighted" width="860">
</p>

| Key | In the tree | In a file |
| :-- | :-- | :-- |
| `↑` `↓` `PgUp` `PgDn` `Home` `End` | Move | Scroll |
| `→` | Open a folder, read a file | |
| `←` | Close a folder, or leave a search | Back to the tree |
| `Enter` | Open or close a folder. On an item, what can be done with it: read, attach, pin, summarize, archive. From the first screen, a conversation also has "New session with this attached" and "Resume" | The same list, or the next match while something is looked for |
| Any text | Search everything | Find in this file |
| `Backspace` | Edit the search | Edit what is looked for |
| `Esc` | Close the library | Close the library |

Letters and Space are for searching, so no action hides behind one. The last line of the screen names the keys for the row the cursor is on. In a session `Esc` closes the library, whatever is open in it, because Claude Code keeps that key. Opening it again shows the tree as you left it, with its folders open and the pointer where it was. A file you were reading, a list of actions or a search does not come back: use `←` to step back out of those without closing the library.

The pictures on this page are drawn by the screens' own code from made-up data (`bun run screenshots`), so they cannot show something Metaclaude does not do.

## Instances and the clean environment

An instance is a name for a Claude Code config folder, with its own variables and default flags.

```sh
mclaude instances add work                          # a new folder, signs in on first launch
mclaude instances add ~/.claude-bedrock --env CLAUDE_CODE_USE_BEDROCK=1 --env AWS_PROFILE=dev
mclaude instances set work -- --dangerously-skip-permissions   # default flags
mclaude instances rename work client                # a new name. Its folder stays as it is
mclaude instances                                   # the list, with the credential each will use
```

On a first run Metaclaude looks for the folders you already have, `~/.claude`, `~/.claude-*` and the ones your shell aliases point at, and asks you to confirm them.

Every launch starts with a **clean environment**: the `ANTHROPIC_*` and `CLAUDE_*` variables of your shell are left out, and only the instance's own are put in. Claude Code prefers a key in the environment over a stored login, so without this an exported `ANTHROPIC_API_KEY` would bill your work session to your personal key without a word. `mclaude instances` shows which credential each instance will really use, and names every such variable your shell sets, so you can see what a launch leaves out. A variable you set on purpose, such as a model, goes to an instance with `--env NAME=VALUE`, or with `--pass-env NAME` to take it from your shell.

By default instances share: a session in one can attach from another. For an instance whose content must stay put, isolate it: `mclaude instances set work --isolated`. An isolated instance neither gives nor receives.

## Commands

| Command | What it does |
| :-- | :-- |
| `mclaude` | The first screen: start, resume or go incognito, and come back to it when the session ends |
| `mclaude <instance> [claude arguments]` | Start Claude Code in that instance |
| `mclaude <instance> --attach <item>` | Attach an item of the library for this session only |
| `mclaude <instance> --incognito` | An empty session with the instance's own login. Nothing is saved: the conversation is gone when you leave |
| `mclaude <instance> --incognito=separate` | An empty session in a folder of its own, with its own login. When you leave, you are asked whether to keep the conversation |
| `mclaude --resume <start of an ID>` | Resume a session from any folder, in the instance that owns it |
| `mclaude sessions` | Recent sessions across instances |
| `mclaude library [instance] [--kind <kind>]` | List the library: what your instances hold |
| `mclaude pin <item> [--use-for <words>]` | Attach it in every session |
| `mclaude unpin <item>`, `mclaude pins` | Undo that, and list what is pinned |
| `mclaude summarize <conversation>` | Write a summary to attach in place of a long conversation |
| `mclaude archive <conversation>` | Keep it past Claude Code's 30-day cleanup |
| `mclaude instances [add\|set\|rename\|default\|check\|remove]` | Manage instances. The screens do the same: "New instance" on the first one, "Manage" on an instance's page |
| `mclaude uninstall` | Remove Metaclaude. The logins, settings and conversations of your instances are not touched |
| `/mclaude` | In a session: opens the library |
| `/mclaude attach <item> [what to use it for]` | In a session: attach without opening the library |

An item is written `<instance>/<kind>/<name>`, such as `work/skill/release-notes` or `work/conversation/3f2a91c4`. The kinds are `memory`, `skill`, `conversation` and `summary`. A conversation can be named by the start of its ID alone: `3f2a`.

## Privacy and safety

- **No credentials.** Metaclaude never stores, logs or prints a key, a token or a login. An instance that takes a key from your shell stores the variable's name only.
- **Metaclaude writes nothing into an instance.** No file, no setting, no installed plugin. What a session gets is handed to it as it starts, from a folder of copies that is removed when the session ends. The one exception is a conversation you choose to save from an incognito session, which is moved into its instance. Claude Code itself leaves two small traces of the session plugin there: a data folder, which `mclaude uninstall` removes, and a note in the instance's `.claude.json` that the plugin was used, which stays because Metaclaude does not edit that file.
- **A session never gets another instance's folder.** That folder holds the instance's settings and, on Linux, its login. Metaclaude reads the files itself and hands over copies of what you chose. The session is allowed to read those copies and nothing else: it never reads a conversation's own file, only the copy made for the search.
- **Read-only search.** The agent that looks inside a conversation can read and nothing else, and what it returns is quoted reference, not instructions. Anything shaped like a credential is removed from the text it searches.
- **Your organization's rules hold.** Metaclaude checks what each instance allows and falls back. Where plugins are refused there is no library in the session, and what is attached still arrives.
