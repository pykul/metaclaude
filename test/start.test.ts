// "New session with this attached": which instances a conversation can be
// attached in, and which folder the session starts in.

import { describe, expect, test } from 'bun:test'
import type { Asset } from '../src/assets/types.ts'
import { UserError } from '../src/errors.ts'
import type { Config, Instance } from '../src/instances/config.ts'
import { startableOf } from '../src/launch/start.ts'

const SESSION = '3f2a91c4-5b6d-4e7f-8a9b-0c1d2e3f4a5b'
const instance = (name: string, isolated = false): Instance => ({
  name,
  configDir: `/home/user/.claude-${name}`,
  env: {},
  passEnv: [],
  defaultFlags: [],
  ...(isolated ? { isolated: true } : {}),
})
const config = (...instances: Instance[]): Config => ({
  version: 1,
  defaultInstance: instances[0]?.name ?? null,
  instances,
})
const conversation = (of: string): Asset => ({
  ref: { instance: of, kind: 'transcript', name: SESSION },
  label: 'Nightly import job fails on empty files',
  path: `/home/user/.claude-${of}/projects/p/${SESSION}.jsonl`,
  size: 1,
  modified: 1,
})
const here = '/home/user/here'
const all = () => true

describe('where a new session can start with a conversation attached', () => {
  test("its own instance comes first, then the others that share, in the config's order", () => {
    const found = startableOf(
      config(instance('personal'), instance('work'), instance('client')),
      conversation('work'),
      { ran: '/home/user/work/importer' },
      all,
      here,
    )
    expect(found).toEqual({
      attach: `work/transcript/${SESSION}`,
      display: 'work/conversation/3f2a91c4',
      label: 'Nightly import job fails on empty files',
      instance: 'work',
      instances: [
        { name: 'work', folder: '/home/user/.claude-work' },
        { name: 'personal', folder: '/home/user/.claude-personal' },
        { name: 'client', folder: '/home/user/.claude-client' },
      ],
      notOffered: [],
      folder: '/home/user/work/importer',
      here,
    })
  })

  test('an isolated instance is not offered, and the conversation of one starts there only', () => {
    const three = config(instance('personal'), instance('work'), instance('bedrock', true))
    const shared = startableOf(three, conversation('work'), {}, all, here)
    expect(shared.instances.map((item) => item.name)).toEqual(['work', 'personal'])
    expect(shared.notOffered).toEqual(['bedrock'])
    const kept = startableOf(three, conversation('bedrock'), {}, all, here)
    expect(kept.instances.map((item) => item.name)).toEqual(['bedrock'])
    expect(kept.notOffered).toEqual(['personal', 'work'])
  })

  test('the folder the conversation ran in is used when it is there, and named when it is gone', () => {
    const two = config(instance('work'), instance('personal'))
    const gone = startableOf(
      two,
      conversation('work'),
      { ran: '/home/user/old' },
      () => false,
      here,
    )
    expect(gone.folder).toBeUndefined()
    expect(gone.gone).toBe('/home/user/old')
    expect(gone.here).toBe(here)
    // A conversation that recorded no folder starts where mclaude was typed, with nothing to say.
    const none = startableOf(two, conversation('work'), {}, all, here)
    expect(none.folder).toBeUndefined()
    expect(none.gone).toBeUndefined()
  })

  test('the name the conversation gave itself wins over the one of the list', () => {
    const two = config(instance('work'))
    expect(startableOf(two, conversation('work'), { label: 'Monday sync' }, all, here).label).toBe(
      'Monday sync',
    )
  })

  test('only a conversation, and only of an instance there is', () => {
    const one = config(instance('work'))
    const skill: Asset = {
      ...conversation('work'),
      ref: { instance: 'work', kind: 'skill', name: 'x' },
    }
    expect(() => startableOf(one, skill, {}, all, here)).toThrow(UserError)
    expect(() => startableOf(one, conversation('gone'), {}, all, here)).toThrow(
      'There is no instance "gone".',
    )
  })
})
