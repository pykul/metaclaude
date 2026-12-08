#!/bin/sh
# Starts Metaclaude's program for one of the plugin's hooks.
#
# A session that Metaclaude started names the program in MCLAUDE_BIN. A
# session that the user started with plain `claude`, in an instance where the
# plugin is installed, does not. Then the program is looked for on the PATH,
# and where the installer puts it. Where there is none, the hook does
# nothing, and /mclaude says how to install it.
#
# usage: run.sh <hook>     with the hook's input on standard input

hook="${1:-}"
bin="${MCLAUDE_BIN:-}"
if [ -z "$bin" ]; then
  bin="$(command -v mclaude 2>/dev/null || true)"
  [ -n "$bin" ] || bin="$HOME/.local/bin/mclaude"
fi
[ -x "$bin" ] || exit 0

case "$hook" in
allow-read)
  # A session that Metaclaude started may read its folder by a setting, and
  # needs no answer here. In any other, this hook runs before every file is
  # read, so the program is started only when the tool call names a folder
  # that could be the session's own.
  [ -z "${MCLAUDE_LAUNCH:-}" ] || exit 0
  input="$(cat)"
  case "$input" in
  */run/*) printf '%s' "$input" | "$bin" hook allow-read ;;
  esac
  ;;
session-end)
  # A launcher tidies up after its own session.
  [ -z "${MCLAUDE_LAUNCH:-}" ] || exit 0
  exec "$bin" hook session-end
  ;;
*)
  exec "$bin" hook "$hook"
  ;;
esac
