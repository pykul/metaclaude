# Fixtures

Transcripts and config folders for tests. Everything here is synthetic or scrubbed. Nothing comes from a real instance.

## instance-a

A config folder with one project, `-home-user-work-proj-a`, and two sessions. Both were recorded on 5 December 2026 with Claude Code v2.1.337, in a throwaway dev instance, and scrubbed with `scripts/scrub-transcript.mjs`.

| Session | What it holds |
|---|---|
| `eb4266cd-2a01-4d01-b3e3-3f9b546bf079` | One question and answer, a generated title, a rename to `fixture-renamed`, a compaction, then a resume with one more question and answer. It has `ai-title`, `custom-title` and `agent-name` entries, a `compact_boundary` and a compaction summary |
| `0c49fe73-f3e3-468e-ad9c-8550deb7442b` | The session that `/clear` started from the first one. It has no conversation, and it inherited the name |

Each session also has a folder with a `custom-title.json` beside its transcript.

What scrubbing changed:

- Paths, the user name and the host name were replaced, so the working directory reads `/home/user/work/proj-a`.
- Request and message ids were replaced.
- Strings over 400 characters were replaced with `<stripped N chars>`. The compaction summary is one of them.
- Entries that record Claude Code's own prompt and tool definitions keep their place and identity fields, and carry `"hollowed": true` in place of their payload.
- The branch and the commits are made up. Claude Code records the branch a session ran on in every entry, and at the start the git status of its folder, with the latest commits. In these files the branch reads `first-draft`, and the three commits have made-up hashes and messages.

## instance-b

A second config folder, written by hand. Nothing in it was recorded. It has one project, `-home-user-work-proj-b`, and two sessions.

| Session | What it holds |
|---|---|
| `3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b` | A short conversation with a tool call and its result, two generated titles of which the later one counts, a second working directory, and a subagent's message. It also holds what a parser must survive: an entry type that does not exist, a line that is not JSON, an empty line, a JSON array, and an object with no type |
| `7c5dcf5d-1111-4222-8333-444455556666` | One prompt and one answer with no title, as `claude -p` leaves it |

It also holds what a session can attach: `CLAUDE.md`, a rule with a `paths` field in `rules/testing.md`, the skill `release-notes` with a second file beside its `SKILL.md`, and the project's memory in `projects/-home-user-work-proj-b/memory/MEMORY.md`.

The tests copy both instances into a temporary folder before they use them, so nothing writes here.

## Adding a recorded fixture

To add a fixture, record it in a dev instance under `.dev/`, never in a real one, then run:

```
node scripts/scrub-transcript.mjs <in.jsonl> <out.jsonl> --map <dev path>=<neutral path>
```

The script refuses to write if the user name, the host name or a key prefix is still in the output.

The script does not know the branch a session ran on or the commits in its git status. Replace them by hand with made-up ones, as in `instance-a`.
