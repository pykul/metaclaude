import { describe, expect, test } from 'bun:test'
import {
  findResume,
  isPrintMode,
  isSubcommand,
  looksLikeName,
  type ResumeFlag,
  takeOwnFlags,
  withResumeValue,
} from '../src/launch/args.ts'

describe('takeOwnFlags', () => {
  test('takes --no-default-flags out and keeps the rest in order', () => {
    const { args, own } = takeOwnFlags(['--model', 'opus', '--no-default-flags', 'fix it'])
    expect(own.noDefaultFlags).toBe(true)
    expect(args).toEqual(['--model', 'opus', 'fix it'])
  })

  test('leaves arguments alone when none is its own', () => {
    const typed = ['-p', 'hello', '--output-format', 'json']
    const { args, own } = takeOwnFlags(typed)
    expect(own.noDefaultFlags).toBe(false)
    expect(args).toEqual(typed)
  })

  test('does not read past --', () => {
    const { args, own } = takeOwnFlags(['-p', '--', '--no-default-flags'])
    expect(own.noDefaultFlags).toBe(false)
    expect(args).toEqual(['-p', '--', '--no-default-flags'])
  })
})

describe('findResume', () => {
  test('finds --resume with a value', () => {
    expect(findResume(['--model', 'opus', '--resume', '3f2a'])).toEqual({
      index: 2,
      value: '3f2a',
      inline: false,
    })
  })

  test('finds -r and the inline form', () => {
    expect(findResume(['-r', 'auth-refactor', 'Finish this'])?.value).toBe('auth-refactor')
    expect(findResume(['--resume=3f2a'])).toEqual({ index: 0, value: '3f2a', inline: true })
  })

  test('has no value when the next argument is an option or missing', () => {
    expect(findResume(['--resume'])?.value).toBeNull()
    expect(findResume(['--resume', '--fork-session'])?.value).toBeNull()
    expect(findResume(['--resume', '--', 'prompt'])?.value).toBeNull()
    expect(findResume(['--resume='])?.value).toBeNull()
  })

  test('is null without the flag, and ignores what follows --', () => {
    expect(findResume(['--continue'])).toBeNull()
    expect(findResume(['-p', '--', '--resume', '3f2a'])).toBeNull()
  })
})

describe('withResumeValue', () => {
  test('replaces the value in both forms', () => {
    const separate = ['--resume', '3f2a', '--fork-session']
    expect(withResumeValue(separate, findResume(separate) as ResumeFlag, 'full-id')).toEqual([
      '--resume',
      'full-id',
      '--fork-session',
    ])
    const inline = ['-p', '--resume=3f2a']
    expect(withResumeValue(inline, findResume(inline) as ResumeFlag, 'full-id')).toEqual([
      '-p',
      '--resume=full-id',
    ])
  })
})

describe('isSubcommand', () => {
  test('knows claude commands by their first word', () => {
    expect(isSubcommand(['auth', 'status'])).toBe(true)
    expect(isSubcommand(['plugin', 'list'])).toBe(true)
    expect(isSubcommand(['update'])).toBe(true)
    expect(isSubcommand(['fix the auth bug'])).toBe(false)
    expect(isSubcommand(['--model', 'opus', 'auth'])).toBe(false)
    expect(isSubcommand([])).toBe(false)
  })
})

describe('isPrintMode', () => {
  test('sees -p and --print before --', () => {
    expect(isPrintMode(['-p', 'hello'])).toBe(true)
    expect(isPrintMode(['--model', 'opus', '--print'])).toBe(true)
    expect(isPrintMode(['hello'])).toBe(false)
    expect(isPrintMode(['--', '-p'])).toBe(false)
  })
})

describe('looksLikeName', () => {
  test('is true for one bare word and false for a prompt or an option', () => {
    expect(looksLikeName('work')).toBe(true)
    expect(looksLikeName('my-team_2')).toBe(true)
    expect(looksLikeName('fix the bug')).toBe(false)
    expect(looksLikeName('--resume')).toBe(false)
    expect(looksLikeName('what?')).toBe(false)
    expect(looksLikeName('')).toBe(false)
  })
})
