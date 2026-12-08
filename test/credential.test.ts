import { describe, expect, test } from 'bun:test'
import { describeCredential, parseAuthStatus } from '../src/instances/credential.ts'

const status = (fields: Record<string, unknown>) => parseAuthStatus(JSON.stringify(fields))

describe('parseAuthStatus', () => {
  test('reads the documented fields and ignores the rest', () => {
    expect(
      status({
        loggedIn: true,
        authMethod: 'claude.ai',
        apiProvider: 'firstParty',
        configDirectory: '/cfg',
        loginExpiresAt: null,
        somethingNew: { nested: true },
      }),
    ).toEqual({
      state: 'known',
      loggedIn: true,
      authMethod: 'claude.ai',
      apiProvider: 'firstParty',
    })
  })

  test('is unknown for output that is not a JSON object', () => {
    expect(parseAuthStatus('Not logged in.').state).toBe('unknown')
    expect(parseAuthStatus('').state).toBe('unknown')
    expect(parseAuthStatus('null').state).toBe('unknown')
  })

  test('drops a key source that does not look like a plain label', () => {
    const odd = status({
      loggedIn: true,
      authMethod: 'api_key',
      apiKeySource: 'sk-ant-api03-abcdef',
    })
    expect(describeCredential(odd)).toBe('API key')
  })
})

describe('describeCredential', () => {
  test('one phrase per method', () => {
    expect(describeCredential(status({ loggedIn: true, authMethod: 'claude.ai' }))).toBe(
      'claude.ai login',
    )
    expect(describeCredential(status({ loggedIn: false, authMethod: 'none' }))).toBe(
      'not logged in',
    )
    expect(
      describeCredential(
        status({ loggedIn: true, authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY' }),
      ),
    ).toBe('API key from ANTHROPIC_API_KEY')
    expect(describeCredential(status({ loggedIn: true, authMethod: 'api_key_helper' }))).toBe(
      'API key from apiKeyHelper',
    )
    expect(describeCredential(status({ loggedIn: true, authMethod: 'oauth_token' }))).toBe(
      'long-lived OAuth token',
    )
    expect(
      describeCredential(
        status({ loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' }),
      ),
    ).toBe('Amazon Bedrock')
    expect(
      describeCredential(
        status({ loggedIn: true, authMethod: 'third_party', apiProvider: 'newCloud' }),
      ),
    ).toBe('newCloud')
    expect(describeCredential({ state: 'new' })).toBe('new folder, signs in on first launch')
  })
})
