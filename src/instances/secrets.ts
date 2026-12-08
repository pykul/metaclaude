// Telling a credential from an ordinary setting.
//
// mclaude never stores or prints a key, a token or a password. It cannot know
// for certain what a value is, so it goes by the variable's name and by the
// shape of the value. A false alarm costs little: the variable can still be
// taken from the shell at launch. A miss would put a secret in a file.

/** A variable name with a credential word in it, as a whole word between underscores. */
const SECRET_NAME = /(^|_)(KEY|APIKEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PASSPHRASE|HEADERS)(_|$)/i

/** Shapes of well-known credentials, wherever they sit in a text. */
const SECRET_SHAPES: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{4,}/, // Anthropic keys and tokens
  /\bsk-[A-Za-z0-9_-]{20,}/, // other keys of the same style
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/, // AWS access key IDs
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./, // JSON web tokens
  /\bAIza[A-Za-z0-9_-]{20,}/, // Google API keys
  /\bya29\.[A-Za-z0-9_-]{10,}/, // Google OAuth tokens
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/, // Slack tokens
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i, // an Authorization header value
  /:\/\/[^/@\s:]+:[^/@\s]+@/, // user:password@ in a URL
]

/** A `"name": "value"` pair inside a flag, as in inline JSON settings. */
const JSON_PAIR = /"([^"\\]{1,80})"\s*:\s*"[^"]/g

export function isSecretName(name: string): boolean {
  return SECRET_NAME.test(name)
}

/** True when text holds something shaped like a credential. */
export function hasSecretShape(text: string): boolean {
  return SECRET_SHAPES.some((shape) => shape.test(text))
}

/** True when a variable looks like it holds a credential, by its name or its value. */
export function looksSecret(name: string, value: string): boolean {
  return isSecretName(name) || hasSecretShape(value)
}

/**
 * True when a command-line flag carries a credential: a known shape, or inline
 * JSON that sets a credential-named key, such as `{"env":{"ANTHROPIC_API_KEY":"..."}}`
 * or an `Authorization` header.
 */
export function flagHoldsSecret(flag: string): boolean {
  if (hasSecretShape(flag)) return true
  for (const match of flag.matchAll(JSON_PAIR)) {
    const key = match[1] as string
    if (isSecretName(key) || /^(proxy-)?authorization$/i.test(key)) return true
  }
  return false
}

/** Text the user typed, quoted for a message. Something shaped like a credential is not repeated. */
export function quoted(text: string): string {
  return hasSecretShape(text) ? 'that value' : `"${text}"`
}

/** The same text with everything shaped like a credential replaced by a mark. */
export function redactSecrets(text: string): string {
  let safe = text
  for (const shape of SECRET_SHAPES) {
    safe = safe.replace(
      new RegExp(shape.source, shape.flags.includes('g') ? shape.flags : `${shape.flags}g`),
      '[credential removed]',
    )
  }
  return safe
}
