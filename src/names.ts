// Every name Metaclaude uses, in one place, so a rename is a one-line change.
// The words a person reads are set out in docs/design/spec.md, under "Words".

import pkg from '../package.json' with { type: 'json' }

/** What the product is called, wherever a person reads its name. The repository and the package are `metaclaude`. */
export const PRODUCT = 'Metaclaude'

/** The command the user types. */
export const COMMAND = 'mclaude'

/** What Metaclaude is, in one line: on the banner of the screens and at the top of the help. */
export const TAGLINE = 'Short sessions, all the context you need'

export const VERSION: string = pkg.version

/** mclaude's own folder, under the home folder. */
export const HOME_FOLDER = '.mclaude'

/** Moves mclaude's own folder. Tests and development use it to stay out of `~/.mclaude`. */
export const HOME_VARIABLE = 'MCLAUDE_HOME'

export const CONFIG_FILE = 'config.json'

/** The Claude Code binary. All instances share it. */
export const CLAUDE_COMMAND = 'claude'

/** The variable that tells Claude Code which config folder to use. */
export const CONFIG_DIR_VARIABLE = 'CLAUDE_CONFIG_DIR'

/** A new instance added by name gets `~/.claude-<name>`. */
export const NEW_INSTANCE_FOLDER_PREFIX = '.claude-'

/** The oldest Claude Code that mclaude supports. */
export const MIN_CLAUDE_VERSION = '2.1.323'

/** Dropping an instance's default flags for one launch. */
export const NO_DEFAULT_FLAGS = '--no-default-flags'

/** Attaching an item of the library for one launch: `--attach <item>`. It can be given several times. */
export const ATTACH_FLAG = '--attach'

/**
 * Starting an incognito session: one that starts empty. Alone, the flag runs
 * it with the instance's own login and saves nothing. `--incognito=separate`
 * runs it in a folder of its own, and asks at the end whether to keep the
 * conversation.
 */
export const INCOGNITO_FLAG = '--incognito'

/**
 * First words that belong to mclaude. An instance cannot take one of these names.
 * Besides the commands, the list keeps a few words that are not commands, such
 * as `incognito` and `setup`, so that an instance can never take a name a
 * command needs. Typed first, such a word starts nothing and says so.
 */
export const OWN_COMMANDS = [
  'instances',
  'sessions',
  'library',
  'pin',
  'unpin',
  'pins',
  'archive',
  'summarize',
  'incognito',
  'setup',
  'uninstall',
  'hook',
  'internal',
  'help',
  'version',
] as const
