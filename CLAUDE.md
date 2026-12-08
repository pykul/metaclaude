# metaclaude

Metaclaude makes context fluid in Claude Code. Any conversation, memory file or skill can be attached to any session, in any of your instances, so a session can stay short and still have the context it needs. It is a launcher and a library. The launcher starts Claude Code in any of your instances, each with its own login. The library is everything those instances hold that a session can use: memory files, skills, conversations and summaries. `mclaude` is its command: you run it instead of `claude`.

It is built as two parts: the `mclaude` launcher and a plugin.

Names: the product is Metaclaude, and that is what a person reads on its screens and in its documents. The repository and the package are `metaclaude`. The command is `mclaude`, and its own folder is `~/.mclaude`.

Read these two files before you plan or change behavior:

- `docs/design/spec.md`: what to build.
- `docs/design/tech-notes.md`: Claude Code facts the design depends on, and the design decisions with their reasons.

These two files are the source of truth. When a decision or a fact changes, update them in the same change.

This file holds for anyone who works in a clone of the repository. "The person" below is whoever you are working for: the one who started this session. A real instance is any Claude Code config folder with a real login, real settings or real conversations in it, whoever it belongs to. What only holds on one machine belongs in `CLAUDE.local.md`, which Claude Code reads beside this file and which git ignores.

## Rules

- **Use the words.** `docs/design/spec.md` has a section "Words". Nothing a person reads or types may use a word from its last column.
- **Write what is, and why.** A document says what Metaclaude does and why. A comment says the same of the code under it. Write for a reader who was in no conversation about the project: no requests, no dates of decisions, no account of how a thing used to be or came to be. Git keeps that. A date stays beside a number that was measured, and beside a fact about Claude Code together with its version. A test holds the Markdown files, the comments and the names of tests to the phrases in `test/helpers/phrases.ts`.
- **Follow the spec.** If something in it cannot be built as written, stop and say so. Do not change the design quietly.
- **Check before you rely.** Check every Claude Code flag, hook, setting and mods API call against the live docs before you use it. Docs index: https://code.claude.com/docs/llms.txt. The mods API is new and changes often. Use the built-in `plugin-authoring` skill for the mod.
- **Never touch a real instance.** Do not read from, write to or start Claude Code against a real config folder, such as `~/.claude` or `~/.claude-*`, on any machine. Develop and test against throwaway folders set with `CLAUDE_CONFIG_DIR`, filled with fixture transcripts. Keep those folders under `.dev/`, which git ignores. Dev test runs may use the `ANTHROPIC_API_KEY` of the shell they run in, passed through the environment only. Be extremely frugal with it: prefer checks that make no model request, and otherwise use the smallest model and the fewest, shortest requests. That key does not exercise the login path, one login per config folder: when a test needs that, ask the person to sign in to a dev instance folder. When a check needs a real instance, give the person the exact command and let them run it. `mclaude instances check` is such a command.
- **What a real instance shows stays out of the repository.** The result of a check on a real instance says what an account and its organization allow. It stays with the person who ran it. Do not write it into a document, a test, a commit or a pull request, and name no company or organization in any of them.
- **Save a pasted prompt first.** When the person pastes a long prompt, save it under `.dev/prompts/` before you start, and work from that file. Then a prompt never has to be read back from a real config folder, which is where Claude Code keeps the record of a session.
- **Deliver at launch.** Metaclaude puts no symlink into an instance, edits none of its settings and installs no plugin into it. The user may install the plugin in an instance themselves. The spec says what a session then gets, under "The plugin by itself".
- **No credentials.** Never store, log or print a token, key or login.
- **One transcript parser.** The transcript format is internal. Keep one parser module, test it with fixtures, and skip unknown entries without failing.
- **Clean fixtures.** Fixtures are synthetic or scrubbed. Never commit a real transcript, path, username or token from anyone's machine.
- **Linux for development, macOS for daily use.** Develop and test on Linux. macOS must work too, because that is where Metaclaude is meant to be used every day. Put macOS-only behavior (Keychain logins, `cp -c` clones, protected folders) behind small interfaces, and keep `docs/design/manual-checks.md` current, so that anyone with a Mac can run it.
- **Every change runs.** Each change ends in something that can be run, with tests. Tell the person what they have to try by hand, which is anything interactive, on a Mac, or with a real login.
- **What a person types is interactive.** `mclaude` with no arguments opens a screen, in the look of Claude Code's own dialogs. Do not ship a plain prompt or an error where the spec describes a screen.
- **Branch and pull request.** Changes reach `main` through a branch and a pull request. Do not commit to `main` directly. Keep one piece of work in one pull request: do not stack a second one on a first that is still open.

## Commands

The launcher is TypeScript on Bun, under `src/`. Its screens use Ink and React. The plugin is under `plugin/`: hooks, an agent and a mod, which Claude Code loads directly.

- `bun install`: once. The launcher's only runtime dependencies are Ink and React.
- `bun run check`: type check, lint and tests. Run it before every commit.
- `bun test`, `bun run typecheck`, `bun run lint`: the three parts. `bun test test/plan.test.ts` runs one file.
- `bun run format`: applies Biome's formatting and safe fixes.
- `bun run embed`: writes `src/plugin/embedded.ts` from the files in `plugin/`. Run it after any change under `plugin/`. A test fails when it is out of date, and `bun run build` runs it first.
- `bun run build`: the single binary, at `dist/mclaude`. `bun run build:mac` cross-builds `dist/mclaude-darwin-arm64` on Linux. That binary has not been run on a Mac yet, so on a Mac run `bun run build` there instead.
- `scripts/dev-mclaude <arguments>`: runs Metaclaude from source with `HOME` and `MCLAUDE_HOME` under `.dev/`. Use it for every run by hand. Never run `bun src/cli.ts` or `dist/mclaude` bare in development: that would use `~/.mclaude` and could start a real instance.
- `scripts/release-check`: what to run on each Claude Code release. It needs no login and makes no model request.
- `bun run bench`: the benchmark of `scripts/bench/`. It makes about twenty short model requests with the key of the shell it runs in, so run it only when the person asks. `bun run bench:report -- --write` puts its tables into `docs/benchmark.md` and its lines into the README, with no request.
- `bun run demo`: records `docs/demo.gif`, the recording at the top of the README, with the script under `scripts/demo/`. It starts a real session and makes a few short model requests with the key of the shell it runs in, so run it only when the person asks, like the benchmark. It needs tmux, asciinema and agg. Its made-up instances live in a throwaway folder under the system's temporary folder and are deleted when it is done: the top of `scripts/demo/run.ts` says why they are not under `.dev/`. Redo the recording when a screen in it has changed, and for each release: its first frame shows the version, beside a picture that is drawn again.
- `bun run screenshots`: draws the pictures of the README and of `docs/guide.md` into `docs/` from the screens' own code.
- `bun run icon`: draws `docs/icon.svg` from the mark in `src/ui/logo.ts`.

The plugin, always with `CLAUDE_CONFIG_DIR` set to a folder under `.dev/`:

- `claude plugin validate plugin`: reads the plugin as Claude Code will.
- `claude plugin test`, run from inside `plugin/`: the mod's tests. From any other folder Claude Code refuses.
- To type-check the mod, load it once in a session, which makes Claude Code write `plugin/.claude-plugin/types/` and `plugin/tsconfig.json`, then run `bunx tsc -p plugin`. Git ignores both.

Tests never start the real `claude`, or any other program that can reach the network: the installer's test has a stand-in for `gh`. They run a stand-in for `claude`, `test/stub/claude`, which records what Metaclaude handed it, plays the policy check and runs the plugin's hook. A new launch behavior gets a test that reads that record. Screens are tested by typing keys into them with `ink-testing-library`.

A check against the real `claude` uses a dev instance under `.dev/`. A made-up provider (`CLAUDE_CODE_USE_BEDROCK=1` with no AWS login) opens a full session that can send nothing to Anthropic, which is enough for anything on screen.

`src/claude.ts` holds what Metaclaude knows about the `claude` command line, and `src/ui/theme.ts` the colors of its dialogs. Check both on each Claude Code release.

Also:

- `mclaude instances check`: reports what each instance allows. The person runs it against real instances, and what it prints stays with them.
- `CONTRIBUTING.md` says the same rules to a person who wants to change the code. `docs/design/manual-checks.md` lists what has to be tried by hand, on a Mac and with a real login.
