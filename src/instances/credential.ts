// Which credential an instance will use.
//
// mclaude asks Claude Code itself, with `claude auth status`, in the same
// clean environment a launch gets. It reads no file of the instance, and it
// never sees a key or a token: the answer names a method, not a secret.
// https://code.claude.com/docs/en/cli-reference.md

import { existsSync } from 'node:fs'
import { cleanEnvironment } from '../launch/env.ts'
import { captureClaude } from '../launch/run.ts'
import type { Env } from '../paths.ts'
import type { Instance } from './config.ts'

export type Credential =
  /** The config folder does not exist yet. Asking would create it, so mclaude does not ask. */
  | { state: 'new' }
  /** Claude Code gave no usable answer. */
  | { state: 'unknown'; reason: string }
  | {
      state: 'known'
      loggedIn: boolean
      /** `none`, `claude.ai`, `oauth_token`, `api_key`, `api_key_helper` or `third_party`. */
      authMethod: string
      /** `firstParty`, `bedrock`, and so on. */
      apiProvider: string
      /** Where an API key comes from, such as the name of a variable. Seen on v2.1.337. */
      apiKeySource?: string
    }

const STATUS_TIMEOUT_MS = 20_000

/**
 * @param cwd where to run the question. Use a neutral folder, not the user's
 *   project: the answer is about the instance, and a project's own settings
 *   should neither change it nor be loaded only to print a list.
 */
export async function credentialInUse(
  instance: Instance,
  shell: Env,
  claude: string,
  cwd: string,
): Promise<Credential> {
  if (!existsSync(instance.configDir)) return { state: 'new' }
  const { env } = cleanEnvironment(shell, instance)
  let result: Awaited<ReturnType<typeof captureClaude>>
  try {
    result = await captureClaude({ claude, args: ['auth', 'status'], env, cwd }, STATUS_TIMEOUT_MS)
  } catch (error) {
    return { state: 'unknown', reason: (error as Error).message }
  }
  if (result.timedOut) return { state: 'unknown', reason: 'claude auth status took too long' }
  return parseAuthStatus(result.stdout)
}

/** Reads the JSON that `claude auth status` prints. Exit code 1 only means "not logged in". */
export function parseAuthStatus(stdout: string): Credential {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return { state: 'unknown', reason: 'claude auth status gave no JSON' }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { state: 'unknown', reason: 'claude auth status gave no JSON object' }
  }
  const status = raw as Record<string, unknown>
  const credential: Credential = {
    state: 'known',
    loggedIn: status.loggedIn === true,
    authMethod: typeof status.authMethod === 'string' ? status.authMethod : 'none',
    apiProvider: typeof status.apiProvider === 'string' ? status.apiProvider : 'firstParty',
  }
  if (typeof status.apiKeySource === 'string' && isPlainLabel(status.apiKeySource)) {
    credential.apiKeySource = status.apiKeySource
  }
  return credential
}

const PROVIDERS: Record<string, string> = {
  bedrock: 'Amazon Bedrock',
  vertex: 'Google Cloud',
  foundry: 'Microsoft Foundry',
}

/** One short phrase for the instances list. */
export function describeCredential(credential: Credential): string {
  if (credential.state === 'new') return 'new folder, signs in on first launch'
  if (credential.state === 'unknown') return `unknown (${credential.reason})`
  if (!credential.loggedIn) return 'not logged in'
  switch (credential.authMethod) {
    case 'claude.ai':
      return 'claude.ai login'
    case 'oauth_token':
      return 'long-lived OAuth token'
    case 'api_key':
      return credential.apiKeySource ? `API key from ${credential.apiKeySource}` : 'API key'
    case 'api_key_helper':
      return 'API key from apiKeyHelper'
    case 'third_party':
      return PROVIDERS[credential.apiProvider] ?? plainLabel(credential.apiProvider)
    case 'none':
      return 'not logged in'
    default:
      return plainLabel(credential.authMethod)
  }
}

/** True for a short word-like value that cannot be a key or a token. */
function isPlainLabel(text: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_ ./-]{0,39}$/.test(text) && !/^sk-/i.test(text)
}

function plainLabel(text: string): string {
  return isPlainLabel(text) ? text : 'another method'
}
