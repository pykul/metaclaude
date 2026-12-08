# Questions

[Back to the README](../README.md)

**How do you get from a session back to Metaclaude?** Leave the session with `/exit`. A session started from the first screen returns to it, with the pointer on the instance you were in. A session started with a command, such as `mclaude work`, returns to the shell.

**How do you resume a session?** Choose its instance on the first screen, then "Resume a session". Or `mclaude --resume <start of its ID>` from any folder, which finds the instance that owns the session and the folder it ran in. When you do not know the instance, search in the library: a conversation it finds can be resumed from there.

**What does an incognito session leave behind?** With the instance's own login (`--incognito`), Claude Code runs in its safe mode and writes neither the conversation nor your prompt history to disk, so the conversation exists only while the session is open. Your memory, CLAUDE.md files, skills, plugins and hooks are off for it. Claude Code still updates its own state file in the instance, which records the folder the session ran in. In a folder of its own (`--incognito=separate`), nothing reaches the instance unless you choose to save the conversation when you leave.

**How is this different from Claude Code's agent view?** Agent view is one screen for the sessions that run in the background: it shows what is running and what needs you, starts new ones, and lets you step into one. Metaclaude comes before that: it decides which instance a session starts in, and what the session can draw on from earlier work. `mclaude <instance> agents` opens agent view for an instance. See [Limits](limits.md) for what a background session keeps.

**How is it different from an account switcher?** A switcher changes which login is active. Some also link skills, settings or history between config folders, so every account sees all of it, always. Metaclaude links nothing: each instance keeps its own folder, you choose what one session gets, and an isolated instance shares nothing at all.

**How is it different from a memory plugin?** A memory plugin records your sessions and feeds some of that back into new ones by itself. Metaclaude does nothing in the background. You attach what a session should know, and an attached conversation is searched only when a question calls for it.

**Why not `/compact`, or a handoff note?** `/compact` keeps you in the same session and puts a summary in place of what was said. A handoff note is a summary you write yourself. Both keep what seemed to matter at the time. An attached conversation keeps every turn, and the new session asks for what it turns out to need.

**Why not `claude --resume`?** Resuming continues one conversation and carries all of it. Attaching lets a new session, in any instance and any folder, ask an old conversation a question and keep only the answer. You can attach several at once.

**Is searching a conversation expensive?** One lookup cost between 0.7 and 2.1 times what the same answer cost with the conversation pasted in, depending on the model. The difference is afterwards: the session carries about 330 tokens for it, not 17,000, on every request that follows. With "use for" on each, six attached conversations cost one lookup, not six.

**Does it change how Claude Code behaves?** It changes two things, both at launch. It adds flags, and it leaves out the `ANTHROPIC_*` and `CLAUDE_*` variables of your shell unless the instance lists them. A variable you set on purpose, such as a model, goes to the instance with `--env` or `--pass-env`, and `mclaude instances` names the ones your shell sets. Nothing else changes: the instance in `~/.claude` is started in its own folder as plain `claude` starts it.

**Does it work with Bedrock, Vertex or a gateway?** An instance carries its own provider variables, so yes for launching. The clean environment is what keeps one provider's variables out of another's session.

**What if your company restricts plugins?** `mclaude instances check` reports what each instance allows. Without the plugin there is no `/mclaude` in the session, and pinned memory and conversations still arrive through launch flags.

**Where does Metaclaude keep its own data?** In `~/.mclaude`: the list of instances, your pins, summaries and archived conversations. Never a credential.
