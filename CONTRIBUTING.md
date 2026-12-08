# Contributing to Metaclaude

[Back to the README](README.md)

Metaclaude is TypeScript on [Bun](https://bun.sh). The launcher is under `src/`, and its screens use Ink and React. The plugin that a session loads is under `plugin/`: hooks, a search agent and the part that draws the library.

## Build, test and run

```sh
bun install
bun run check          # types, lint and the tests. Run it before every commit
bun run build          # the single program, at dist/mclaude
scripts/dev-mclaude    # run from source, against throwaway folders under .dev/
```

- **Run from source with `scripts/dev-mclaude` only.** It sets `HOME` and `MCLAUDE_HOME` to folders under `.dev/`, which git ignores. `bun src/cli.ts` or `dist/mclaude` run bare would use your own `~/.mclaude` and could start one of your real instances.
- **One test file:** `bun test test/plan.test.ts`. The three parts of the check are `bun test`, `bun run typecheck` and `bun run lint`, and `bun run format` applies the formatting.
- **After a change under `plugin/`,** run `bun run embed`. The program carries the plugin inside it, and a test fails when the two differ.
- **The plugin by itself,** always with `CLAUDE_CONFIG_DIR` set to a folder under `.dev/`: `claude plugin validate plugin` reads it as Claude Code will, and `claude plugin test`, run from inside `plugin/`, runs the tests of the part that draws.
- **After a change to a screen,** `bun run screenshots` draws the pictures of the README and the guide again, from the screens' own code.
- **The benchmark costs money.** `bun run bench` makes model requests with the key of your shell. `bun run bench:report -- --write` only writes the numbers that are already in `bench/results.json` into the documents.
- **The recording costs a little.** `bun run demo` records `docs/demo.gif`, the recording at the top of the README: a real session on the smallest model, a few short requests for each take. It needs `ANTHROPIC_API_KEY` in your shell, and tmux, [asciinema](https://docs.asciinema.org/manual/cli/) and [agg](https://docs.asciinema.org/manual/agg/) on the `PATH` or in `.dev/tools/bin/`. Everything in it is made up, and before a take is kept its text is searched for the key, your user name, the machine's name and any real path. Nothing else in the repository makes a model request.

## The rules a change is held to

- **The words.** Everything a person reads or types uses the words of the table in [the spec](docs/design/spec.md), under "Words", and none of the words in its last column. A test holds the screens and the help to it, and `test/docs.test.ts` holds the documents to part of it.
- **What is, and why.** A document says what Metaclaude does and why, and a comment says the same of the code under it, to a reader who was in no conversation about the project. Who asked for a thing, when it was decided and how it used to be are left to git. A test holds the Markdown files, the comments and the names of tests to the phrases in `test/helpers/phrases.ts`.
- **No real instance.** Development and tests never read from, write to or start Claude Code against a real config folder, such as `~/.claude`. Your own config folders are real instances too. Use throwaway folders under `.dev/`, set with `CLAUDE_CONFIG_DIR`. A session with a made-up provider (`CLAUDE_CODE_USE_BEDROCK=1` and no AWS login) opens fully and can send nothing, which is enough for anything on screen.
- **What a real instance shows stays with you.** When a check does need a real login, run it yourself, and keep what it printed out of the repository: no result of such a check, and no name of a company or an organization, in a document, a test, a commit or a pull request.
- **No credentials.** Nothing stores, logs or prints a key, a token or a login.
- **Synthetic fixtures.** The fixtures under `test/fixtures/` are made up or scrubbed. Never commit a real conversation, path, user name or token. [Their own page](test/fixtures/README.md) says how they were made.
- **Tests never start the real `claude`,** or any other program that can reach the network. They run a stand-in, `test/stub/claude`, which records what Metaclaude handed it. A new launch behavior gets a test that reads that record. Screens are tested by typing keys into them.
- **One parser for conversation files.** Their format is internal to Claude Code. It is read in one module, `src/transcript/`, which skips what it does not know.
- **Check Claude Code's facts before you rely on them.** Every flag, hook and setting is checked against [the live docs](https://code.claude.com/docs/llms.txt), and the tech notes say for each fact whether it is documented or was only observed.
- **Branch and pull request.** Changes reach `main` through a branch and one pull request for one piece of work. The checks run on Linux and on macOS for each one.
- **Design changes go into the design documents** in the same change: what Metaclaude does into the spec, and the facts and decisions behind it into the tech notes.

## When Claude Code has a new release

```sh
scripts/release-check
```

It needs no login and makes no model request. It runs what can be checked against a throwaway folder: the commands and flags Metaclaude relies on, the plugin and its tests, and the launcher's own checks. It ends with a short list of what to look at by hand. Two files hold what Metaclaude knows about Claude Code and are the first to look at when something moved: `src/claude.ts` for its command line, and `src/ui/theme.ts` for the colors of its dialogs.

## Releasing

The version is in `package.json` and in `plugin/.claude-plugin/plugin.json`. Change both, run `bun run embed` and `bun run screenshots`, and merge. The pictures of the first screen show the version, and a test fails while one shows another. The recording starts on the first screen, so it shows the version as well, beside one of those pictures in the README: make it again too, with `bun run demo`. It refuses to record with another Claude Code than the one the picture names: `scripts/demo/frame.ts` says which. The description on GitHub, in the repository's About field, is the one in `package.json`: when that line has changed, set it there too, with `gh repo edit --description`. A tag `v<version>` on `main` starts the release workflow, which builds the program for Linux and macOS, on x64 and arm64, and publishes them with their checksums. `scripts/install.sh` installs from the latest release.

## Where the design is

- [`docs/design/spec.md`](docs/design/spec.md): what Metaclaude does, and the words it uses.
- [`docs/design/tech-notes.md`](docs/design/tech-notes.md): the Claude Code facts the design rests on, the decisions, and what was checked.
- [`docs/design/manual-checks.md`](docs/design/manual-checks.md): what has to be tried by hand, on a Mac and with a real login.
- [`CLAUDE.md`](CLAUDE.md): the same rules, as Claude Code reads them when it works in this repository.
