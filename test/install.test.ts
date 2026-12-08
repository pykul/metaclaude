// The one-command installer, `scripts/install.sh`, run for real against a
// stand-in for a release: a small server on this machine that holds a program
// and its checksum. Nothing is downloaded from anywhere else.
//
// The installer falls back to `gh`, GitHub's own program, which can reach the
// network. So `gh` is a stand-in too, first on the PATH of every run: it notes
// what it was asked, and refuses as a `gh` that is not signed in does, unless
// a test gives it files to hand over.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const INSTALLER = join(import.meta.dir, '../scripts/install.sh')
// The file the installer downloads on this machine.
const NAME = `mclaude-${process.platform === 'darwin' ? 'darwin' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
const PROGRAM = '#!/bin/sh\necho "a stand-in for mclaude"\n'
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

let root: string
let server: ReturnType<typeof Bun.serve>
/** The folder with the stand-in for `gh`, and the file it notes its calls in. */
const tools = () => join(root, 'tools')
const ghLog = () => join(root, 'gh.log')
/** What `gh` was asked, one call a line. */
const askedOfGh = () =>
  existsSync(ghLog()) ? readFileSync(ghLog(), 'utf8').trim().split('\n') : []
/** Writes the stand-in for `gh`: it notes its arguments, then runs `then`. */
function standInGh(then: string): void {
  mkdirSync(tools(), { recursive: true })
  writeFileSync(join(tools(), 'gh'), `#!/bin/sh\necho "$*" >> "${ghLog()}"\n${then}\n`)
  chmodSync(join(tools(), 'gh'), 0o755)
}
/** The files of the "release", by name. A test changes them before it installs. */
let files: Record<string, string>
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mclaude-install-'))
  // Not signed in: it says so and fails, as the real one does.
  standInGh('echo "To get started with GitHub CLI, please run:  gh auth login" >&2\nexit 4')
  files = { [NAME]: PROGRAM, SHA256SUMS: `${sha(PROGRAM)}  ${NAME}\n${sha('x')}  mclaude-other\n` }
  server = Bun.serve({
    port: 0,
    fetch: (request) => {
      const name = new URL(request.url).pathname.slice(1)
      const body = files[name]
      return body === undefined ? new Response('Not Found', { status: 404 }) : new Response(body)
    },
  })
})
afterEach(() => {
  server.stop(true)
  rmSync(root, { recursive: true, force: true })
})

/** Runs the installer as `curl … | sh` does: the script on standard input. */
async function install(env: Record<string, string> = {}, path = '/usr/bin:/bin') {
  // The stand-in for `gh` comes before anything the machine has.
  const withStandIn = `${tools()}:${path}`
  const child = Bun.spawn(['sh'], {
    stdin: Bun.file(INSTALLER),
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      HOME: join(root, 'home'),
      PATH: withStandIn,
      MCLAUDE_INSTALL_DIR: join(root, 'bin'),
      MCLAUDE_DOWNLOAD_BASE: `http://127.0.0.1:${server.port}`,
      ...env,
    },
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code }
}
const installed = () => join(root, 'bin', 'mclaude')

describe('the installer', () => {
  test('is one command: it downloads the program for this machine, checks it and makes it runnable', async () => {
    const result = await install()
    expect(result.code).toBe(0)
    expect(readFileSync(installed(), 'utf8')).toBe(PROGRAM)
    const run = Bun.spawnSync([installed()])
    expect(run.stdout.toString()).toBe('a stand-in for mclaude\n')
    expect(result.stdout).toContain(`Installed ${installed()}`)
    // The folder is not on the PATH here, so it says what to do about that.
    expect(result.stdout).toContain(`Add ${join(root, 'bin')} to your PATH, then run: mclaude`)
    // Nothing else is left in the folder.
    expect(readdirSync(join(root, 'bin'))).toEqual(['mclaude'])
  })

  test('goes to ~/.local/bin when no folder is named, and says "Run: mclaude" when that is on the PATH', async () => {
    const home = join(root, 'home')
    const result = await install(
      { MCLAUDE_INSTALL_DIR: '' },
      `${join(home, '.local/bin')}:/usr/bin:/bin`,
    )
    expect(result.code).toBe(0)
    expect(existsSync(join(home, '.local/bin/mclaude'))).toBe(true)
    expect(result.stdout).toContain('Run: mclaude')
  })

  test('installs nothing when the download does not match its published checksum', async () => {
    files[NAME] = `${PROGRAM}# changed on the way\n`
    const result = await install()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(
      'The download does not match its published checksum. Nothing was installed.',
    )
    expect(readdirSync(join(root, 'bin'))).toEqual([])
  })

  test('replaces an earlier program, and leaves it alone when the new one is refused', async () => {
    mkdirSync(join(root, 'bin'), { recursive: true })
    writeFileSync(installed(), 'the one before')
    files.SHA256SUMS = `${sha('something else')}  ${NAME}\n`
    expect((await install()).code).toBe(1)
    expect(readFileSync(installed(), 'utf8')).toBe('the one before')
    files.SHA256SUMS = `${sha(PROGRAM)}  ${NAME}\n`
    expect((await install()).code).toBe(0)
    expect(readFileSync(installed(), 'utf8')).toBe(PROGRAM)
  })

  test('a release that cannot be reached says so, and installs nothing', async () => {
    files = {}
    const result = await install()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`Could not download ${NAME}. Nothing was installed.`)
    // The repository the script comes from is public, so nothing is said about signing in.
    expect(result.stderr).not.toContain('gh auth login')
    expect(readdirSync(join(root, 'bin'))).toEqual([])
    // GitHub's own program was tried for the program, and it was the stand-in.
    expect(askedOfGh()).toHaveLength(1)
    expect(askedOfGh()[0]).toStartWith(
      `release download --repo pykul/metaclaude --pattern ${NAME} `,
    )
  })

  test('for a copy of the repository that was named, it says how a private one is reached', async () => {
    files = {}
    const result = await install({ MCLAUDE_REPO: 'someone/their-copy' })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`Could not download ${NAME}. Nothing was installed.`)
    expect(result.stderr).toContain(
      'If someone/their-copy is private, sign in first with: gh auth login',
    )
    expect(askedOfGh()[0]).toStartWith(
      `release download --repo someone/their-copy --pattern ${NAME} `,
    )
  })

  test("the `gh` that the installer finds is the stand-in, never the machine's own", async () => {
    const found = Bun.spawnSync(['sh', '-c', 'command -v gh'], {
      env: { PATH: `${tools()}:/usr/bin:/bin` },
    })
    expect(found.stdout.toString().trim()).toBe(join(tools(), 'gh'))
    // A download that works needs no `gh` at all.
    expect((await install()).code).toBe(0)
    expect(askedOfGh()).toEqual([])
  })

  test("where a download needs a login, GitHub's own program fetches the same files", async () => {
    // The server knows nothing, as GitHub answers for a private copy of the repository.
    // A stand-in for `gh` hands over the files, and notes what it was asked for.
    const release = { ...files }
    files = {}
    for (const [name, text] of Object.entries(release)) writeFileSync(join(root, name), text)
    standInGh(
      `while [ $# -gt 0 ]; do case "$1" in --pattern) name="$2"; shift ;; --output) out="$2"; shift ;; esac; shift; done\ncp "${root}/$name" "$out"`,
    )

    const copy = { MCLAUDE_REPO: 'someone/their-copy' }
    const result = await install(copy)
    expect(result.code).toBe(0)
    expect(readFileSync(installed(), 'utf8')).toBe(PROGRAM)
    const asked = askedOfGh()
    expect(asked).toHaveLength(2)
    expect(asked[0]).toStartWith(
      `release download --repo someone/their-copy --pattern ${NAME} --output `,
    )
    expect(asked[1]).toContain('--pattern SHA256SUMS')
    // The checksum is checked whichever way the files came.
    writeFileSync(join(root, NAME), 'not the program')
    expect((await install(copy)).code).toBe(1)
    expect(readFileSync(installed(), 'utf8')).toBe(PROGRAM)
  })
})
