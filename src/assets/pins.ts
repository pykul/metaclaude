// Pins: the assets that are attached in every session.
//
// A pin is a reference and a few words on what to use it for, kept in `<mclaude folder>/pins.json`. It
// never holds the asset itself. What a pin puts into a session is worked out
// at launch, from the asset as it is then.

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { UserError } from '../errors.ts'
import { ASSET_KINDS, type AssetRef, sameAsset } from './types.ts'

export interface Pin {
  asset: AssetRef
  /** What Claude should use it for, in a few words. May be empty. */
  useFor: string
  /** When it was pinned, as an ISO time. */
  addedAt: string
}

const PINS_FILE = 'pins.json'
const PINS_VERSION = 1

export function loadPins(home: string): Pin[] {
  const path = join(home, PINS_FILE)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new UserError(`Cannot read ${path}: ${(error as Error).message}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new UserError(`${path} is not valid JSON: ${(error as Error).message}`)
  }
  const list = (raw as { pins?: unknown } | null)?.pins
  return Array.isArray(list) ? list.flatMap(parsePin) : []
}

function parsePin(raw: unknown): Pin[] {
  const pin = raw as {
    asset?: Partial<AssetRef>
    useFor?: unknown
    addedAt?: unknown
  } | null
  const asset = pin?.asset
  if (
    !asset ||
    typeof asset.instance !== 'string' ||
    typeof asset.name !== 'string' ||
    !ASSET_KINDS.includes(asset.kind as never)
  ) {
    return []
  }
  return [
    {
      asset: { kind: asset.kind as AssetRef['kind'], instance: asset.instance, name: asset.name },
      useFor: typeof pin?.useFor === 'string' ? pin.useFor : '',
      addedAt: typeof pin?.addedAt === 'string' ? pin.addedAt : '',
    },
  ]
}

export function savePins(home: string, pins: readonly Pin[]): void {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const path = join(home, PINS_FILE)
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
  const body = `${JSON.stringify({ version: PINS_VERSION, pins }, null, 2)}\n`
  writeFileSync(temporary, body, { mode: 0o600, flag: 'wx' })
  renameSync(temporary, path)
}

/** Adds a pin, or replaces what one that is there already is used for. */
export function withPin(pins: readonly Pin[], asset: AssetRef, useFor: string, now: Date): Pin[] {
  const rest = pins.filter((pin) => !sameAsset(pin.asset, asset))
  return [...rest, { asset, useFor: useFor.trim(), addedAt: now.toISOString() }]
}

export function withoutPin(pins: readonly Pin[], asset: AssetRef): Pin[] {
  return pins.filter((pin) => !sameAsset(pin.asset, asset))
}

export function isPinned(pins: readonly Pin[], asset: AssetRef): boolean {
  return pins.some((pin) => sameAsset(pin.asset, asset))
}
