#!/usr/bin/env node
// Turns a transcript from a throwaway dev instance into a fixture that is
// safe to commit. Runs on Node or Bun and needs no packages.
//
// usage: scrub-transcript.mjs <in.jsonl> <out.jsonl> [--map from=to]... [--limit n]
//
// What it does to every string value and every key:
//   1. applies each --map replacement, longest "from" first
//   2. replaces this machine's home folder, user name and host name
//   3. replaces API keys, request ids, message ids and email addresses
//   4. replaces a string longer than the limit (400) with "<stripped N chars>",
//      which drops system prompts, summaries and signatures
// Entries that record what a request looked like (the prompt snapshot and the
// request shape and blobs) are hollowed: they keep their place and identity
// fields and lose their payload, so no prompt or tool definition is committed.
// Lines that are not JSON are dropped and counted.
//
// It then reads its own output and fails if the user name, the host name or
// a key prefix is still there. Never run it on a transcript from a real
// instance: scrubbing is a safety net, not a licence to commit real data.

import { readFileSync, writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'

const args = process.argv.slice(2)
const files = []
const maps = []
let limit = 400
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--map') {
    const pair = args[++i] ?? ''
    const at = pair.indexOf('=')
    if (at < 1) fail(`--map needs from=to, got "${pair}"`)
    maps.push([pair.slice(0, at), pair.slice(at + 1)])
  } else if (args[i] === '--limit') {
    limit = Number(args[++i])
  } else {
    files.push(args[i])
  }
}
if (files.length !== 2 || !Number.isInteger(limit) || limit < 1) {
  fail('usage: scrub-transcript.mjs <in.jsonl> <out.jsonl> [--map from=to]... [--limit n]')
}

const user = userInfo().username
const host = hostname()
const replacements = [
  ...maps,
  [homedir(), '/home/user'],
  [`/home/${user}`, '/home/user'],
  [`/Users/${user}`, '/Users/user'],
  [`-home-${user}-`, '-home-user-'],
  [`-Users-${user}-`, '-Users-user-'],
].sort((a, b) => b[0].length - a[0].length)

const patterns = [
  [/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-REDACTED'],
  [/\breq_[A-Za-z0-9]{6,}/g, 'req_fixture'],
  [/\bmsg_[A-Za-z0-9]{6,}/g, 'msg_fixture'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, 'user@example.com'],
]

function scrubText(text) {
  let out = text
  for (const [from, to] of replacements) out = out.split(from).join(to)
  for (const [pattern, to] of patterns) out = out.replace(pattern, to)
  out = out.split(user).join('user')
  if (host) out = out.split(host).join('host')
  return out
}

function scrub(value) {
  if (typeof value === 'string') {
    const text = scrubText(value)
    return text.length > limit ? `<stripped ${text.length} chars>` : text
  }
  if (Array.isArray(value)) return value.map(scrub)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [scrubText(key), scrub(inner)]),
    )
  }
  return value
}

// Entry kinds whose payload is Claude Code's own prompt and tool text.
const hollowKinds = new Set(['api-request-shape', 'api-request-blob', 'attachment:prompt_snapshot'])
const identityKeys = ['type', 'subtype', 'sessionId', 'uuid', 'parentUuid', 'timestamp', 'version']

function hollow(entry) {
  const inner = entry.attachment
  const kind =
    inner !== null && typeof inner === 'object' && typeof inner.type === 'string'
      ? `${entry.type}:${inner.type}`
      : entry.type
  if (!hollowKinds.has(kind)) return entry
  const kept = Object.fromEntries(identityKeys.filter(key => key in entry).map(key => [key, entry[key]]))
  if (kind.startsWith('attachment:')) kept.attachment = { type: inner.type }
  return { ...kept, hollowed: true }
}

let dropped = 0
const lines = []
for (const line of readFileSync(files[0], 'utf8').split('\n')) {
  if (line.trim() === '') continue
  try {
    lines.push(JSON.stringify(scrub(hollow(JSON.parse(line)))))
  } catch {
    dropped += 1
  }
}
const output = lines.join('\n') + '\n'

const lower = output.toLowerCase()
const leaks = []
if (lower.includes(user.toLowerCase()) && user.toLowerCase() !== 'user') leaks.push('the user name')
if (host && lower.includes(host.toLowerCase()) && host.toLowerCase() !== 'host') leaks.push('the host name')
if (/sk-ant-(?!REDACTED)/.test(output)) leaks.push('a key prefix')
if (leaks.length > 0) fail(`not written: the output still contains ${leaks.join(' and ')}`)

writeFileSync(files[1], output)
console.log(`${lines.length} entries written, ${dropped} dropped, ${output.length} bytes`)

function fail(message) {
  console.error(message)
  process.exit(1)
}
