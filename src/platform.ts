// What differs between macOS and Linux, kept in one place.
//
// - Where a login is stored: the Keychain on macOS, keyed to the config
//   folder, and `<config folder>/.credentials.json` on Linux. mclaude reads
//   neither. It only needs `claude auth logout` to remove one.
// - Cloning a file: asked for through the copy flag in `assets/archive.ts`,
//   which gives a clone on APFS and a plain copy elsewhere.
// - Folders macOS guards, and Windows drives mounted in WSL: below.

import { join } from 'node:path'
import { type Env, isInside, userHome } from './paths.ts'

export type Platform = 'darwin' | 'linux' | string

/**
 * Folders macOS asks permission for before a program may read them. A config
 * folder in one of them leads to permission prompts for Claude Code and for
 * mclaude. A dot-folder in the home folder needs no grant.
 */
function protectedFolders(home: string): string[] {
  return [
    join(home, 'Desktop'),
    join(home, 'Documents'),
    join(home, 'Downloads'),
    join(home, 'Library', 'Mobile Documents'),
    join(home, 'Library', 'CloudStorage'),
  ]
}

/** A warning for an instance kept in a folder macOS protects, or null. */
export function protectedFolderWarning(
  folder: string,
  env: Env,
  platform: Platform = process.platform,
): string | null {
  if (platform !== 'darwin') return null
  const guarded = protectedFolders(userHome(env)).find((place) => isInside(folder, place))
  if (!guarded) return null
  return `It is inside ${guarded}, which macOS protects. Expect to be asked for access, and a session of another instance may not be able to read its files.`
}

/**
 * A warning when a folder sits on a Windows drive mounted in WSL. Such a
 * drive is slow, and as WSL mounts it by default it keeps no Linux file
 * permissions: a file made for its user alone can be read by every user
 * (observed on WSL 2: mode 600 reads back as 777). Metaclaude's own folder
 * holds copies of conversation text that are made that way.
 */
export function mountWarning(folder: string, platform: Platform = process.platform): string | null {
  if (platform !== 'linux' || !/^\/mnt\/[a-z](\/|$)/.test(folder)) return null
  return `${folder} is on a Windows drive. It is slow there, and Windows drives do not keep Linux file permissions by default. Keep it on the Linux side, for example with MCLAUDE_HOME.`
}
