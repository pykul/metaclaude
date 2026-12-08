// What mclaude knows about the `claude` command line. Checked against the docs
// and against `claude --help` of v2.1.337. Check it again on each release:
// https://code.claude.com/docs/en/cli-reference.md

/**
 * First words that `claude` treats as a command and not as a prompt.
 * From `claude --help`, plus the commands the docs list that the help omits
 * (`daemon`, `remote-control`, `rc`, `self-hosted-runner`).
 */
export const CLAUDE_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'accept-program',
  'agents',
  'attach',
  'auth',
  'auto-mode',
  'daemon',
  'doctor',
  'gateway',
  'import',
  'install',
  'kill',
  'logs',
  'mcp',
  'plugin',
  'plugins',
  'purge',
  'rc',
  'remote-control',
  'respawn',
  'rm',
  'self-hosted-runner',
  'setup-token',
  'stop',
  'ultrareview',
  'update',
  'upgrade',
])

/**
 * True for a variable that configures Claude Code: `ANTHROPIC_*`, `CLAUDE_*`
 * and `CLAUDECODE`. Every credential and provider selector that can override
 * an instance's own login has one of these names. Cloud credentials such as
 * `AWS_*` only count once a `CLAUDE_CODE_USE_*` selector is set.
 */
export function isClaudeVariable(name: string): boolean {
  return name === 'CLAUDECODE' || name.startsWith('CLAUDE_') || name.startsWith('ANTHROPIC_')
}

/**
 * Variables that decide which credential or provider Claude Code uses, in the
 * order the docs give. Used only to name what the shell sets, never to read it.
 * https://code.claude.com/docs/en/authentication.md#authentication-precedence
 */
export function choosesCredential(name: string): boolean {
  return (
    CREDENTIAL_VARIABLES.has(name) ||
    (name.startsWith('CLAUDE_CODE_USE_') && name !== 'CLAUDE_CODE_USE_POWERSHELL_TOOL')
  )
}

const CREDENTIAL_VARIABLES: ReadonlySet<string> = new Set([
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_PROFILE',
  'ANTHROPIC_FEDERATION_RULE_ID',
  'ANTHROPIC_ORGANIZATION_ID',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CONFIG_DIR',
])

/** The words `claude auth status` uses for `authMethod`. */
export type AuthMethod =
  | 'none'
  | 'claude.ai'
  | 'oauth_token'
  | 'api_key'
  | 'api_key_helper'
  | 'third_party'

/** Compares two versions such as `2.1.337`. Negative when `a` is older. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map((part) => Number.parseInt(part, 10) || 0)
  const right = b.split('.').map((part) => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * Starts a session with the user's customizations off: CLAUDE.md, skills,
 * plugins, hooks, MCP servers, custom commands and agents, auto memory and
 * more. The login, the model and the permissions work as usual. A plugin
 * passed with `--plugin-dir` is off too (observed on v2.1.337).
 * https://code.claude.com/docs/en/debug-your-config.md
 */
export const SAFE_MODE_FLAG = '--safe-mode'

/**
 * Set to 1, Claude Code writes no transcript and no prompt history, in any
 * mode, and the session cannot be resumed.
 * https://code.claude.com/docs/en/env-vars.md
 */
export const SKIP_HISTORY_VARIABLE = 'CLAUDE_CODE_SKIP_PROMPT_HISTORY'

/**
 * Set to 1, it turns off background sessions and agent view for one session:
 * `/background`, the left arrow, `--bg`, `claude agents` and the supervisor
 * that would run them. An incognito session gets it, so it ends with its
 * terminal and cannot be left running in a folder that is about to be emptied.
 * https://code.claude.com/docs/en/env-vars.md
 * https://code.claude.com/docs/en/settings-reference#disableagentview
 */
export const NO_BACKGROUND_VARIABLE = 'CLAUDE_CODE_DISABLE_AGENT_VIEW'

/**
 * Claude Code sets it in every background session, to that session's folder
 * under `jobs/` in the config folder. The folder's name is the ID the session
 * is listed by and attached with. A hook runs with Claude Code's environment,
 * so the plugin's hook sees it.
 * https://code.claude.com/docs/en/agent-view.md#where-state-is-stored
 * https://code.claude.com/docs/en/hooks.md
 */
export const JOB_DIR_VARIABLE = 'CLAUDE_JOB_DIR'

/**
 * Prints an instance's sessions as a JSON array: "the supported way to read
 * session state from outside Claude Code". `--all` keeps the background
 * sessions that are done or stopped on the list, until they are removed.
 * https://code.claude.com/docs/en/agent-view.md#read-session-state-from-a-script
 */
export const LIST_SESSIONS_ARGS: readonly string[] = ['agents', '--json', '--all']

/** Steps back into a background session: `claude attach <id>`. */
export const ATTACH_COMMAND = 'attach'
