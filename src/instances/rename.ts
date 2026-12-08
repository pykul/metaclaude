// Renaming an instance. The name is how Metaclaude files what it keeps for
// an instance in its own folder, so a rename moves those along: the pins of
// its files, its summaries, its archived conversations, its incognito folder
// and the record of what its sessions had attached. The instance's own
// config folder is not touched: a rename changes what Metaclaude calls it,
// not where it lives.

import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadPins, savePins } from '../assets/pins.ts'
import { UserError } from '../errors.ts'
import { incognitoFolder } from '../launch/incognito.ts'
import { isLaunchId, loadLaunch, saveLaunch } from '../launch/launches.ts'
import { type Config, checkInstanceName, findInstance, requireInstance } from './config.ts'

/** The folders of Metaclaude's own that hold one sub-folder per instance, by its name. */
const BY_NAME = ['summaries', 'archive'] as const

/**
 * Renames an instance in the config and in everything Metaclaude keeps under
 * its name. The config that comes back is not saved yet.
 *
 * @param isAlive tells whether a launcher's process is still running
 * @throws UserError when the new name cannot be used, or a session that has
 *   something of this instance is running
 */
export function renameInstance(
  config: Config,
  home: string,
  from: string,
  to: string,
  isAlive: (pid: number) => boolean,
): Config {
  requireInstance(config, from)
  if (to === from) return config
  checkInstanceName(to)
  if (findInstance(config, to)) {
    throw new UserError(`An instance named "${to}" already exists.`)
  }

  // A session that is open now would lose track of what it has attached.
  const launches = launchRecords(home)
  const busy = launches.find(
    (record) =>
      record.pid > 0 &&
      isAlive(record.pid) &&
      (record.instance === from || record.attached.some((item) => item.asset.instance === from)),
  )
  if (busy) {
    throw new UserError(
      busy.instance === from
        ? `A session of "${from}" is open. Rename the instance when that session has ended.`
        : `A session of "${busy.instance}" is open with something of "${from}" attached. Rename the instance when that session has ended.`,
    )
  }

  // What an instance of that name left behind, if one was removed earlier, must not be taken over.
  const moves = [
    ...BY_NAME.map((folder) => [join(home, folder, from), join(home, folder, to)] as const),
    [incognitoFolder(home, from), incognitoFolder(home, to)] as const,
  ].filter(([source]) => existsSync(source))
  const taken = moves.find(([, target]) => existsSync(target) && readdirSync(target).length > 0)
  if (taken) {
    throw new UserError(
      `Metaclaude still keeps files under the name "${to}", from an instance that was removed: ${taken[1]}. Choose another name, or move that folder away first.`,
    )
  }

  for (const [source, target] of moves) {
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
    renameSync(source, target)
  }
  const pins = loadPins(home)
  if (pins.some((pin) => pin.asset.instance === from)) {
    savePins(
      home,
      pins.map((pin) =>
        pin.asset.instance === from ? { ...pin, asset: { ...pin.asset, instance: to } } : pin,
      ),
    )
  }
  // A session that is resumed later finds what it had attached through these.
  for (const record of launches) {
    const touched =
      record.instance === from || record.attached.some((item) => item.asset.instance === from)
    if (!touched) continue
    saveLaunch(home, {
      ...record,
      instance: record.instance === from ? to : record.instance,
      attached: record.attached.map((item) =>
        item.asset.instance === from ? { ...item, asset: { ...item.asset, instance: to } } : item,
      ),
    })
  }

  return {
    ...config,
    defaultInstance: config.defaultInstance === from ? to : config.defaultInstance,
    instances: config.instances.map((instance) =>
      instance.name === from ? { ...instance, name: to } : instance,
    ),
  }
}

function launchRecords(home: string) {
  let names: string[]
  try {
    names = readdirSync(join(home, 'launches'))
  } catch {
    return []
  }
  return names.flatMap((name) => {
    const id = name.replace(/\.json$/, '')
    const record = name.endsWith('.json') && isLaunchId(id) ? loadLaunch(home, id) : undefined
    return record ? [record] : []
  })
}

/**
 * Splits a line of flags into words, as a shell would for plain text: spaces
 * separate, and single or double quotes keep a value with spaces together.
 * Nothing is expanded. An open quote is refused.
 */
export function splitFlags(text: string): string[] {
  const words: string[] = []
  let word = ''
  let quote: string | null = null
  let started = false
  for (const character of text) {
    if (quote) {
      if (character === quote) quote = null
      else word += character
    } else if (character === '"' || character === "'") {
      quote = character
      started = true
    } else if (/\s/.test(character)) {
      if (started || word) words.push(word)
      word = ''
      started = false
    } else {
      word += character
    }
  }
  if (quote) throw new UserError(`A quote is left open: ${quote}`)
  if (started || word) words.push(word)
  return words
}

/**
 * A list of flags as one line that `splitFlags` reads back the same. Null
 * when a flag holds both kinds of quote, which one line cannot carry.
 */
export function joinFlags(flags: readonly string[]): string | null {
  const words: string[] = []
  for (const flag of flags) {
    if (flag !== '' && !/[\s"']/.test(flag)) words.push(flag)
    else if (!flag.includes('"')) words.push(`"${flag}"`)
    else if (!flag.includes("'")) words.push(`'${flag}'`)
    else return null
  }
  return words.join(' ')
}
