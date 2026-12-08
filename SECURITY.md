# Security

Metaclaude starts Claude Code under your logins and hands sessions copies of what your instances hold. An instance is one account's Claude Code config folder. A hole in Metaclaude matters, so please report one privately.

## What to report

- Anything that exposes a login, a key or a token: stored in a file, written to a log, printed, or carried into a copy that a session reads.
- Anything that lets one instance's content reach a session it should not reach, such as a session of an isolated instance, or an incognito session.
- Anything that makes Metaclaude write into a Claude Code config folder, beyond the one case the README names.

## How

Use GitHub's private vulnerability reporting on this repository: the "Report a vulnerability" button under the Security tab. Please do not open a public issue for it. Say which version you ran (`mclaude --version`), on which system, and how to see the problem. Leave real keys and real conversations out of the report.

## Which version

The latest release. Fixes go into a new release, and earlier ones are not patched.
