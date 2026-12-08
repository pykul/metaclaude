import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureClaude, claudeVersion, findClaude } from '../src/launch/run.ts'
import { STUB_DIR } from './helpers/sandbox.ts'

let folder: string
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'mclaude-run-')))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** Runs a shell script in place of `claude`, to act out a command that misbehaves. */
function capture(script: string, timeoutMs: number) {
  return captureClaude(
    { claude: '/bin/sh', args: ['-c', script], env: { PATH: '/usr/bin:/bin' }, cwd: folder },
    timeoutMs,
  )
}

describe('captureClaude', () => {
  test('returns the output and the exit code', async () => {
    expect(await capture('echo hello; exit 3', 5000)).toEqual({
      code: 3,
      stdout: 'hello\n',
      timedOut: false,
    })
  })

  test('a command that ignores a polite stop is still cut off at the time limit', async () => {
    const started = performance.now()
    const result = await capture('trap "" TERM; sleep 5', 300)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(result.timedOut).toBe(true)
    expect(result.code).toBe(-1)
  })

  test('output held open after the command ended is not waited for, and is kept', async () => {
    const started = performance.now()
    const result = await capture('sleep 5 & echo done', 4000)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(result).toEqual({ code: 0, stdout: 'done\n', timedOut: false })
  })

  test('endless output is cut off', async () => {
    const started = performance.now()
    const result = await capture('yes', 4000)
    expect(performance.now() - started).toBeLessThan(3000)
    expect(result.stdout.length).toBeLessThanOrEqual(256 * 1024)
  })

  test('passes the given environment and nothing else', async () => {
    const result = await captureClaude(
      { claude: '/bin/sh', args: ['-c', 'echo "$ONLY-$HOME"'], env: { ONLY: 'this' }, cwd: folder },
      5000,
    )
    expect(result.stdout).toBe('this-\n')
  })
})

describe('findClaude', () => {
  test('gives a full path even when PATH holds a relative folder', () => {
    const file = join(folder, 'claude')
    writeFileSync(file, '#!/bin/sh\n')
    chmodSync(file, 0o755)
    expect(findClaude({ PATH: '.' }, folder)).toBe(file)
    expect(findClaude({ PATH: folder }, '/')).toBe(file)
  })

  test('says how to install when claude is missing', () => {
    expect(() => findClaude({ PATH: folder }, folder)).toThrow(/not on your PATH/)
    expect(() => findClaude({}, folder)).toThrow(/not on your PATH/)
  })
})

describe('claudeVersion', () => {
  test('reads the version, and is null when claude is missing', async () => {
    const path = `${STUB_DIR}:${process.execPath.replace(/\/[^/]+$/, '')}:/usr/bin:/bin`
    expect(await claudeVersion({ PATH: path, STUB_VERSION: '2.1.400' }, folder)).toBe('2.1.400')
    expect(await claudeVersion({ PATH: folder }, folder)).toBeNull()
  })
})
