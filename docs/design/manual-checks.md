# Manual checks

Development and the automated tests run on Linux, against throwaway folders and with no login. These are the checks that take a person: on a Mac, on a real terminal, and with a real login. Anyone with a Mac can run them.

**What you find stays with you.** The result of a check on a real instance says what an account and its organization allow. It is not written into this file, into the tech notes or anywhere else in the repository, and neither is the name of a company or an organization. Keep your own notes outside the repository. What belongs here is the check itself: fix an item when a screen has changed, and add one when a change brings something new to try. When a check fails, open an issue that says what you did and what you saw, with no account, organization or folder name of yours in it.

Metaclaude itself needs no Keychain access and asks for none. Where the Keychain is named below, it is Claude Code's own stored login that is being looked at: one per config folder.

## Before Metaclaude: Claude Code's own logins

- [ ] **One login per config folder.** Pick a new, empty folder, such as `~/.claude-mclaude-test`.
  1. `CLAUDE_CONFIG_DIR=~/.claude-mclaude-test claude auth status` reports `"loggedIn": false`.
  2. `CLAUDE_CONFIG_DIR=~/.claude-mclaude-test claude auth login` asks for a login once.
  3. The same `auth status` command now reports `"loggedIn": true`, and a second `claude` start in that folder does not ask again.
  4. Your other instances are still logged in.
- [ ] **Logout removes the stored login.** `CLAUDE_CONFIG_DIR=~/.claude-mclaude-test claude auth logout`, then search Keychain Access for "Claude Code". No entry for the test folder should remain. Delete the test folder afterwards.

## The launcher

These are the first runs against real instances and a real login, on any machine. Start with an instance of your own that no organization manages, and pin something small.

- [ ] **Install.** The one command of the README puts `mclaude` in `~/.local/bin`, and the program starts without a Gatekeeper complaint. Or build it: in the repository, `bun install`, `bun run check`, `bun run build`, then copy `dist/mclaude` to a folder on your `PATH`. `mclaude --version` prints both versions.
- [ ] **A release.** The latest release holds four programs, for Linux and macOS on x64 and arm64, and `SHA256SUMS`. The installer picks the one for your Mac.
- [ ] **Add your instances.** `mclaude instances add ~/.claude` names the first one `claude`. Add the others by folder, or as `mclaude instances add <name> <folder>`. For a provider instance, add its variables: `--env CLAUDE_CODE_USE_BEDROCK=1 --env AWS_PROFILE=<profile>`.
- [ ] **Credential in use.** `mclaude instances` shows `claude.ai login` for each instance you are signed in to, and the provider for a provider instance. A row that reads `unknown` or looks wrong is a defect to report: the logged-in answer of `claude auth status` was not seen in development. Say what the row read, not which account it was.
- [ ] **Clean environment.** `ANTHROPIC_API_KEY=dummy mclaude instances` shows the same credentials as before, and its last line names `ANTHROPIC_API_KEY` as removed. For contrast, `ANTHROPIC_API_KEY=dummy claude auth status` reports `api_key`.
- [ ] **Launch.** `mclaude claude` opens a normal session. `/status` shows that instance's login and folder. `! echo ${ANTHROPIC_API_KEY:-unset}` prints `unset`, even with a key exported in the shell you started from.
- [ ] **The terminal.** In that session: typing, Ctrl+C on a line of text, Ctrl+Z then `fg`, and resizing the window all behave as they do under plain `claude`. After `/exit`, `echo $?` prints 0.
- [ ] **Choosing.** `mclaude` with no arguments opens the first screen, "Choose an instance": the instances, numbered, then the groups "Library" and "Instances", whose rows each have a letter. Enter or a number opens an instance's page, and a letter opens the row it marks. A number never opens a row of the two groups. On the page, Enter starts a new session: two keys from the first screen.
- [ ] **A new instance.** `n`, a name, Enter, Enter. The instance is in the list with the folder `~/.claude-<name>`, and its first start asks for a login. `n` again with a folder such as `~/.claude-old`: it asks for the name, with a suggestion filled in.
- [ ] **A folder made by hand.** `mkdir -p ~/.claude-test/projects`, then `mclaude`. A line under the instances says "Found on this machine", and `f` adds it. Remove it again from its page, under Manage, "Remove it from Metaclaude", then `rm -r ~/.claude-test`.
- [ ] **Renaming.** Pin a memory file of an instance, then open the instance, `m`, "Rename it". The list shows the new name, `mclaude <new name>` starts it in the same folder with the same login, and `mclaude pins` shows the pin under the new name. While a session of that instance is open in another window, the rename is refused and says why.
- [ ] **Default flags.** `mclaude instances set claude -- --dangerously-skip-permissions`, then `mclaude claude` starts in bypass mode and `mclaude claude --no-default-flags` does not. `mclaude instances set claude --` clears the flags again.
- [ ] **Sessions.** `mclaude sessions` lists your recent sessions from every instance, with the names you know them by.
- [ ] **Resume.** From a folder that has nothing to do with it, `mclaude --resume <ID from the list>` opens that session in the right instance and in its own folder. Try one from each instance.
- [ ] **Nothing lost.** Afterwards `CLAUDE_CONFIG_DIR=<folder> claude auth status` still reports each instance as logged in. For `~/.claude`, leave the variable out: `claude auth status`.

## The screens

- [ ] **First run.** Move `~/.mclaude` aside if it exists, then run `mclaude`. It lists the Claude Code folders it found, with where each came from, all selected, and says that nothing in them is changed. An alias in your shell profile gives the name and the variables. A key written in an alias is not copied, and the row says so.
- [ ] **The whole window.** Type a few commands so the terminal has something on it, then `mclaude`. The screen takes the whole window: the mark is at the top, the hints are on the last line, and none of the earlier output shows. Esc brings the earlier output back exactly. The same in Terminal, in the terminal you use daily and inside tmux if you use it.
- [ ] **The look.** In Terminal and in the terminal you use daily, the screen reads like one of Claude Code's own dialogs: the rule on top, the pointer, the colors. The mark at the top is an M in three colors: its blocks join up, with no gaps between them. Beside it are the name with the version, the line "Short sessions, all the context you need", and Claude Code's version. On a light background, try `MCLAUDE_THEME=light mclaude`.
- [ ] **The library.** "Open the library" on the first screen, or `l`, opens a tree of what the instances hold, in color. The heading "Library" on the first screen says how many items are pinned. The arrows move, Right opens a folder or reads a file, Left closes. Typing searches names and contents, and typing in a file finds in it. Enter on an item lists what can be done with it, with "Read it" first. Space opens nothing. Esc goes back one step. The last line names the keys for the row the cursor is on, with each key in orange and the words in the terminal's own text color, on every screen.
- [ ] **Pin from the first screen.** `p` opens the library under "Metaclaude library · pin an item". Enter on a skill or a memory file pins it at once, on a conversation it asks for the few words first, and on a pinned item it unpins. Esc goes back, and the heading "Library" counts the new pin.
- [ ] **Sharing.** After a first run that added several instances, the screen asks "Which instances share?", and `s` on the first screen asks it again. Deselect an instance whose content must stay where it is, such as one that an organization manages. Its row on the first screen then reads `isolated`.
- [ ] **Protected folders.** If an instance lives under Documents, Desktop, Downloads or iCloud Drive, its row shows a warning.
- [ ] **Hand-over.** Choose an instance and start typing at once. Everything you typed is in Claude Code's prompt.
- [ ] **Coming back.** Start a session from the screen, then `/exit`. The screen is back, says the session has ended and points at its instance. Esc there returns to the shell. `mclaude <instance>` followed by `/exit` returns to the shell directly.
- [ ] **An error is not covered.** Give an instance a default flag that Claude Code does not know, `mclaude instances set <instance> -- --no-such-flag`, and start a new session in it from the first screen. Claude Code's own line, "unknown option", stays on the screen. Under it Metaclaude says that Claude Code ended with an error, and waits for Enter before it draws the first screen again. Clear the flag with `mclaude instances set <instance> --`.
- [ ] **Resume from the screen.** Open an instance, then "Resume a session". It lists that instance's sessions, newest first, with their folders, and the list fits the window. Typing a few words that were said in an old conversation finds it. Enter resumes it in the folder it ran in. Two sessions with the same name each show their branch and size, so they can be told apart.
- [ ] **A short window.** In a window of 24 lines the screen still fits: the mark is one line, and nothing scrolls.

## What each instance allows

- [ ] **The check.** `mclaude instances check` prints one line for each instance. It starts no conversation and makes no model request. What it prints is yours to keep: see the top of this page.
- [ ] **The library in a session, seen once.** After one session in an instance, `mclaude instances` no longer says that `/mclaude` and the row under the prompt have not been seen. Where it still does, on an instance that an organization manages, that organization refuses the part of a plugin that draws on the screen, and that is expected.

## Pins and attachments

- [ ] **The move.** `mclaude sessions`, then `mclaude <instance> --attach <short ID>` with a long session of yours. Ask the new session something only the old one knew. Claude asks the conversation-search agent, and the answer names the conversation and its dates.
- [ ] **The move, on the screens.** `mclaude`, then `l`, find a long conversation of yours by something said in it, Enter, "New session with this attached". The question names the conversation and the folder the session starts in, with the conversation's own instance first and no isolated instance among the rows. Enter starts Claude Code in that folder, and the row under the prompt reads "1 attached". Esc on the question leads back to the library as it was. Then the same from an instance's page: "Resume a session", `→` on a session, and its second row. Enter on the list still resumes. For a conversation whose folder is gone, the question says so and the session starts in the folder you ran `mclaude` in.
- [ ] **A pin reaches a session.** `mclaude library`, then pin a short memory file and a skill from one instance. Start a session in another instance that shares, and ask Claude for something only that memory file says, and whether the skill is available.
- [ ] **A subagent gets it too.** With a memory file and a conversation pinned, ask Claude to start a subagent and have it say, without using a tool, what Metaclaude attached. It names both.
- [ ] **A pinned conversation.** `mclaude pin <short ID> --use-for "<what it knows>"`. In a new session, ask something only that conversation can answer, as in "The move".
- [ ] **The row.** Under the prompt: "Metaclaude · instance <name> · nothing attached · /mclaude opens the library", with "Metaclaude" in orange, the instance's name in pink and `/mclaude` in violet, the three colors of the mark. With a status line of your own, yours stays under it.
- [ ] **The row stays one line.** In a session with two conversations with long names attached, make the window narrower step by step. The row never breaks onto a second line. First "opens the library" goes, then `/mclaude`, then the two names get shorter, then one name stands with `+1`, then only "2 attached".
- [ ] **Opening the library again.** In `/mclaude`, read a file with the right arrow, press Esc, then `/mclaude` again: the tree is back, with the pointer on that file, and the arrows move it.
- [ ] **The library in a session.** `/mclaude` opens the same tree over the whole window, under the header "Metaclaude library" and the instance's name, also in an instance with hundreds of memory files and conversations. Find a conversation by something said in it, press Enter on it, choose "Attach to this session" and give it a few words. Esc closes it, and `/mclaude` opens it again where it was. The row updates, and Claude knows about it in the next message without being told.
- [ ] **A memory index.** Pin the `MEMORY.md` of a project whose memory has several files: `p` on the first screen, or `mclaude pin <instance>/memory/projects/<project>/memory/MEMORY.md`. The line that confirms the pin says how many memory files it links to. Start a session in another instance and ask what one of the linked files says. Claude reads the copy and answers, without being told where it is, and without a permission question.
- [ ] **No question at start.** `mclaude <instance>` opens the session without Claude Code asking to trust a folder.
- [ ] **The default folder.** `mclaude claude` and plain `claude` open the same instance in the same state: the same trusted folders and MCP servers, and no first-run questions in either.
- [ ] **Skill pickup during a session.** A skill attached in the library can be used without a restart. A row `Reloaded skills` shows when it arrives, and the slash menu lists the skill with `(attached)` beside it.
- [ ] **Resume keeps attachments.** Leave that session and `mclaude --resume <its short ID>`. What was attached is attached again.
- [ ] **Through Claude Code's own list.** In a session, `/resume` to another one that had attachments, and `/clear`. The row still shows them.
- [ ] **Nothing in the instance.** `ls ~/.claude/skills ~/.claude/rules` shows no file from Metaclaude. `ls ~/.mclaude/run` is empty when no session runs.

## Incognito

- [ ] **From the screen.** Open an instance, then "Incognito session". It offers two kinds, and says for each what happens to the conversation when you leave the session and which login it uses. It also says that such a session cannot be sent to the background.
- [ ] **Nothing saved, with your own login.** Choose "Nothing is saved", or run `mclaude <instance> --incognito`. No login is asked for. Claude Code says "Safe mode: all customizations are off" and "Transcript saving is off". Say something, then `/exit`: no question is asked, the first screen says that nothing of the session was saved, and "Resume a session" does not list that conversation. Up-arrow in the next session does not bring the prompt back.
- [ ] **One login, in the separate folder.** `mclaude <instance> --incognito=separate` asks for a login the first time, and not the second.
- [ ] **Empty start.** In the separate kind the row reads `incognito`. Claude knows nothing that is pinned and has no memory.
- [ ] **The end.** After a short conversation and `/exit`, Metaclaude asks whether to keep it. Save, then `mclaude --resume <short ID>` opens it in the instance. Discard, and it is gone.
- [ ] **The wipe.** `ls -A ~/.mclaude/incognito/<instance>` shows `.claude.json` and nothing of the session. The login survives it.

## Summarize and archive

- [ ] **Summarize.** In the library, Enter on a long conversation and then "Summarize" writes a summary of at most 500 words and lists it under Summaries. `mclaude summarize <short ID>` does the same from the shell, billed to the conversation's own instance.
- [ ] **Clone.** Archiving a large conversation on APFS takes no extra space: compare `df -k ~` before and after `mclaude archive <short ID>`.
- [ ] **The warning.** A conversation older than about 23 days shows a warning mark in the library, and the warning itself when the cursor is on it.

## Only the plugin

- [ ] **Only the plugin.** In one instance, in a session, `/plugin install mclaude --marketplace pykul/metaclaude`. Start plain `claude` there: the row reads "Metaclaude · instance <name> · nothing attached · /mclaude opens the library", and `/mclaude` opens the library with that one instance. Attach a conversation and ask something only it can answer: Claude searches it and is not asked for permission to read the copy. `/clear`, then `/exit`: `ls ~/.mclaude/run` holds nothing of the session. Then start the same instance with `mclaude <instance>`: it works as before, with your other instances in the library.

## Sessions in the background

- [ ] **The background.** In a session started from the first screen with a conversation attached, say something, then `/bg`. The first screen says "The session is running in the background" with `mclaude <instance> attach <id>`, and that command opens the session again. Ask it something only the attached conversation can answer: the search still works.
- [ ] **The other way in.** In another session, press the left arrow on an empty prompt. Agent view opens. Leave it with Ctrl+C twice: Metaclaude says the session is running in the background, as above.
- [ ] **Its end.** `mclaude <instance> rm <id>` ends a background session. After the next start of anything through `mclaude`, `ls ~/.mclaude/run` no longer holds a folder for it. Before that, `mclaude uninstall` refuses and names that `rm` command.
- [ ] **Incognito stays in front.** In an incognito session of each kind, `/bg` is an unknown command and the left arrow on an empty prompt does nothing.

## Uninstall

- [ ] **Uninstall.** `mclaude uninstall` asks first, and asks again before deleting archived conversations. Afterwards Keychain Access has no "Claude Code" entry for an incognito folder, `~/.mclaude` is gone or holds only `archive`, and every instance still starts with `CLAUDE_CONFIG_DIR=<folder> claude`, or plain `claude` for `~/.claude`, and is still logged in.
