# Limits

[Back to the README](../README.md)

- **The macOS builds have not been run.** Each release carries one program for Linux and one for macOS, each for x64 and for arm64. Development is on Linux, and the tests of each change run from source on Linux and on macOS.
- **A real login has not been through every path.** Development uses throwaway folders and no login. [The manual checks](design/manual-checks.md) list what is left to try on a Mac and with a real login.
- **Terminal only.** Sessions started from the VS Code extension or the desktop app do not go through Metaclaude. They run as plain Claude Code.
- **Background and cloud sessions get nothing.** A session started in the background or in the cloud (`--bg`, `--cloud`, `--teleport`, `--desktop`, `--environment`) is passed to Claude Code as it is, with nothing attached.
- **A session sent to the background keeps what was attached.** `/bg`, or a left arrow on an empty prompt, moves a session to Claude Code's background, and Metaclaude then says "The session is running in the background" with the command that steps back in: `mclaude <instance> attach <id>`. The hint Claude Code prints, `claude attach <id>`, finds only a session of the default folder. What the session has attached stays for as long as Claude Code lists it, stopped or not. `mclaude <instance> rm <id>` ends it and takes it off the list, and its conversation stays.
- **An incognito session gets nothing that is pinned.** With the instance's own login, Claude Code runs with every customization off, the plugin included: the session has no memory and no library, and nothing can be attached to it. The separate kind, `--incognito=separate`, starts empty in a folder of its own, and there you can attach.
- **An incognito session cannot go to the background.** It ends when you leave it, so `/bg` and the left arrow are off in it.
- **Agent view is Claude Code's own.** `mclaude <instance> agents` opens it for that instance. The sessions it starts are started by Claude Code, not by Metaclaude, so they get no pins and no library.
- **Skills from plugins are not listed.** Only skills in an instance's own `skills` folder can be attached.
- **Linked memory files are read on demand.** They are not loaded with the file that links to them, also when it imports them with `@path`, which Claude Code loads for its own `CLAUDE.md`. A link out of the attached file's folder is not followed.
- **Long memory files.** A memory file over about 9,000 characters is not loaded into the session: Claude is told where it is and reads it.
- **Search reads newest first, for a few seconds.** With thousands of long conversations it may stop before the oldest, and it says so.
- **The benchmark is small.** See [how to read it](benchmark.md).
- **Where an organization refuses the plugin, a session has no library.** There is no `/mclaude` and no row under the prompt, so nothing can be searched or attached from inside the session. What is pinned, or attached as the session starts, still arrives. `mclaude instances check` says what each instance allows, and [How it works](how-it-works.md#when-an-organization-restricts-plugins) has the rest.
- **With only the plugin installed, a session has its own instance's library.** Other instances, the clean environment, incognito and the first screen need the launcher: start with `mclaude`. An attached skill is given to Claude as a file to read, not as a skill it can call. What you attached to one conversation ends with `/clear`. Pins stay.
