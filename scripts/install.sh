#!/bin/sh
# Installs Metaclaude: one program, `mclaude`, downloaded from the latest release.
# No repository is cloned and nothing is built.
#
# usage:  curl -fsSL https://raw.githubusercontent.com/pykul/metaclaude/main/scripts/install.sh | sh
#
# It puts `mclaude` in ~/.local/bin, or in the folder named by MCLAUDE_INSTALL_DIR.
# MCLAUDE_REPO names another copy of the repository to take the release from,
# such as a private one of your own.
# The download is checked against the checksum published with the release.
# It needs Claude Code on your PATH already. Nothing else is installed.
# To remove everything again: mclaude uninstall

set -eu

REPO="${MCLAUDE_REPO:-pykul/metaclaude}"
DIR="${MCLAUDE_INSTALL_DIR:-$HOME/.local/bin}"

case "$(uname -s)" in
Darwin) os=darwin ;;
Linux) os=linux ;;
*)
  echo "mclaude runs on macOS and Linux. This is $(uname -s)." >&2
  exit 1
  ;;
esac
case "$(uname -m)" in
arm64 | aarch64) arch=arm64 ;;
x86_64 | amd64) arch=x64 ;;
*)
  echo "No mclaude build for $(uname -m)." >&2
  exit 1
  ;;
esac

if command -v sha256sum >/dev/null 2>&1; then
  sum() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  sum() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
  echo "Neither sha256sum nor shasum was found, so the download cannot be checked." >&2
  exit 1
fi

name="mclaude-$os-$arch"
# MCLAUDE_DOWNLOAD_BASE names another place that holds the release's files. Tests use it.
base="${MCLAUDE_DOWNLOAD_BASE:-https://github.com/$REPO/releases/latest/download}"
mkdir -p "$DIR"
# Download beside the target and rename, so a running mclaude is replaced safely.
tmp="$DIR/.mclaude.download.$$"
sums="$DIR/.mclaude.sums.$$"
trap 'rm -f "$tmp" "$sums"' EXIT

# Fetches one file of the release. A private copy of the repository, named
# with MCLAUDE_REPO, answers "not found" to a download without a login. So
# GitHub's own program is tried after that: it is signed in where the user has
# run `gh auth login`.
fetch() {
  if curl -fsSL "$base/$1" -o "$2" 2>/dev/null; then return 0; fi
  if command -v gh >/dev/null 2>&1; then
    rm -f "$2"
    if gh release download --repo "$REPO" --pattern "$1" --output "$2" 2>/dev/null; then return 0; fi
  fi
  return 1
}

echo "Downloading $name from the latest release of $REPO"
for file in "$name:$tmp" "SHA256SUMS:$sums"; do
  if ! fetch "${file%%:*}" "${file#*:}"; then
    echo "Could not download ${file%%:*}. Nothing was installed." >&2
    # The hint is for a copy that was named: the repository this script comes from is public.
    if [ -n "${MCLAUDE_REPO:-}" ]; then
      echo "If $REPO is private, sign in first with: gh auth login" >&2
    fi
    exit 1
  fi
done

wanted="$(grep " $name\$" "$sums" | cut -d' ' -f1)"
got="$(sum "$tmp")"
if [ -z "$wanted" ] || [ "$wanted" != "$got" ]; then
  echo "The download does not match its published checksum. Nothing was installed." >&2
  exit 1
fi

chmod 755 "$tmp"
mv -f "$tmp" "$DIR/mclaude"

echo "Installed $DIR/mclaude"
if ! command -v claude >/dev/null 2>&1; then
  echo "Claude Code is not on your PATH yet. Install it first: https://code.claude.com/docs/en/setup"
fi
case ":$PATH:" in
*":$DIR:"*) echo "Run: mclaude" ;;
*) echo "Add $DIR to your PATH, then run: mclaude" ;;
esac
