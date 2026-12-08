// One launch, from what was typed to the exit code: pick the instance,
// prepare what the session gets, start `claude`, and tidy up when the session
// ends. `claude` can return while the session runs on in the background: then
// nothing is tidied up, and the launcher says how to step back in.

import { existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isatty } from 'node:tty'
import { parseAsset } from '../assets/resolve.ts'
import { assetId } from '../assets/types.ts'
import { ATTACH_COMMAND } from '../claude.ts'
import { UserError } from '../errors.ts'
import {
  changeInstance,
  findInstance,
  type Instance,
  loadConfig,
  type Policy,
  saveConfig,
} from '../instances/config.ts'
import { assumedPolicy, checkPolicy, policyIsStale } from '../instances/policy.ts'
import { COMMAND, INCOGNITO_FLAG, PRODUCT } from '../names.ts'
import { type Env, mclaudeHome, tildePath } from '../paths.ts'
import { askChoice, openHome, openScreen } from '../screen.ts'
import { backgroundLine, leftRunning, listBackgroundWith } from './background.ts'
import { type Delivery, isDeliverable, prepareDelivery } from './delivery.ts'
import { type LaunchEnd, runHome, startFolder } from './home.ts'
import {
  incognitoFolder,
  incognitoSessions,
  prepareIncognito,
  saveIncognitoSessions,
  wipeIncognito,
} from './incognito.ts'
import { type Attached, forgetLaunch, loadLaunch, processIsAlive } from './launches.ts'
import { planLaunch, withDefaultFlags } from './plan.ts'
import { claudeVersion, findClaude, runClaude } from './run.ts'
import { canReach } from './staging.ts'

export interface Streams {
  out: (line: string) => void
  err: (line: string) => void
}

/** The exit code when a screen is left without starting anything, as after Ctrl+C. */
const QUIT_CODE = 130

export async function launchCommand(
  argv: readonly string[],
  shell: Env,
  cwd: string,
  streams: Streams,
): Promise<number> {
  const interactive = isatty(0) && isatty(1)
  // At a terminal, `mclaude` alone is home: the first screen, and each session
  // started from it comes back to it. A command that was typed runs once.
  if (interactive && argv.length === 0) {
    return runHome(
      (context) => openHome(context, shell, cwd),
      (words, folder) => launchOnce(words, shell, startFolder(folder, cwd), streams, interactive),
      (code) => showFailure(code, streams),
    )
  }
  const end = await launchOnce(argv, shell, cwd, streams, interactive)
  return typeof end === 'number' ? end : end.code
}

/**
 * Says that Claude Code ended with an error, under what it printed, and waits
 * for Enter before the first screen takes the window again. The reason is in
 * Claude Code's own words on the terminal, such as "No conversation found
 * with session ID", and the launcher cannot repeat it: Claude Code writes
 * straight to the terminal.
 *
 * @returns false when the wait was cut off, as with Ctrl+C
 */
async function showFailure(code: number, streams: Streams): Promise<boolean> {
  streams.err('')
  streams.err(
    `${COMMAND}: Claude Code ended with an error (exit code ${code}). What it said is above.`,
  )
  streams.err(`${COMMAND}: Press Enter to go back to ${PRODUCT}, or Ctrl+C to leave.`)
  // A shell reads the line, so the terminal stays as the shell and Claude Code left it.
  const child = Bun.spawn(['sh', '-c', 'read -r _'], { stdio: ['inherit', 'inherit', 'inherit'] })
  // Ctrl+C ends the wait. The launcher goes on to leave in its own way.
  const ignore = () => {}
  process.on('SIGINT', ignore)
  try {
    return (await child.exited) === 0
  } finally {
    process.off('SIGINT', ignore)
  }
}

/**
 * One launch of `claude`, from the words after `mclaude` to the exit code,
 * and with it the background sessions the launch left running, if any.
 */
async function launchOnce(
  argv: readonly string[],
  shell: Env,
  cwd: string,
  streams: Streams,
  interactive: boolean,
): Promise<number | LaunchEnd> {
  // While there are no instances yet, any launch at a terminal opens the
  // screen first: it is where they are made.
  const home = mclaudeHome(shell)
  let config = loadConfig(home, shell)
  const choose = async (): Promise<Instance | undefined> => {
    const choice = await openScreen(argv, shell, cwd)
    if (choice.kind === 'quit') return undefined
    config = loadConfig(home, shell)
    return findInstance(config, choice.instance)
  }
  let chosen: Instance | undefined
  if (interactive && config.instances.length === 0) {
    chosen = await choose()
    if (!chosen) return QUIT_CODE
  }

  const plan = await planLaunch({
    config,
    argv,
    shell,
    cwd,
    interactive,
    incognitoFolder: (instance) => incognitoFolder(home, instance.name),
    ...(chosen ? { chosen } : {}),
    choose: async () => {
      const instance = await choose()
      if (!instance) throw new UserError('No instance chosen.', QUIT_CODE)
      return instance
    },
  })
  const claude = findClaude(shell, cwd)
  const note = (text: string) => streams.err(`${COMMAND}: ${text}`)
  for (const text of plan.notes) note(text)

  // Only the separate kind has a folder to prepare, and a conversation to ask about at the end.
  const incognito = plan.own.incognito === 'separate'

  // A `claude` command, or a launch mclaude does not stay in front of, goes through as it is.
  if (!plan.session || !isDeliverable(plan.args)) {
    if (plan.own.attach.length > 0) note('--attach has no effect on this command.')
    if (plan.own.incognito === 'login' && !plan.session) {
      note(
        `${INCOGNITO_FLAG} has no effect on this command. For the separate incognito folder, such as to sign it in: ${INCOGNITO_FLAG}=separate`,
      )
    }
    // `auth login` and the like reach the incognito folder. It holds a login,
    // so no other user of the machine may open it.
    if (incognito)
      mkdirSync(incognitoFolder(home, plan.instance.name), { recursive: true, mode: 0o700 })
    return runClaude({ claude, args: plan.args, env: plan.env, cwd: plan.cwd })
  }

  // Incognito with the instance's own login: Claude Code runs in the
  // instance's folder with every customization off, the plugin included, and
  // writes nothing down. So there is nothing to hand it and nothing to tidy up.
  if (plan.own.incognito === 'login') {
    if (plan.own.attach.length > 0) {
      throw new UserError(
        `An incognito session with the instance's own login loads nothing, so nothing can be attached to it. To attach, use the separate kind: ${INCOGNITO_FLAG}=separate`,
      )
    }
    return runClaude({ claude, args: plan.args, env: plan.env, cwd: plan.cwd })
  }

  const attach: Attached[] = plan.own.attach.map((text) => {
    const asset = parseAsset(text, config, home)
    if (!canReach(config, asset.ref.instance, plan.instance.name)) {
      const isolated = findInstance(config, asset.ref.instance)?.isolated
        ? asset.ref.instance
        : plan.instance.name
      throw new UserError(
        `${assetId(asset.ref)} cannot be attached here: instance "${isolated}" is isolated.`,
      )
    }
    return { asset: asset.ref, useFor: '' }
  })
  const policy = await policyFor(home, plan.instance, shell, claude, note)
  // One incognito session of an instance at a time: its end wipes the folder they would share.
  const unlock = incognito ? prepareIncognito(home, plan.instance, processIsAlive) : () => {}
  // Claude Code is asked about an instance's background sessions once in this launch.
  const background = listBackgroundWith(shell, cwd)
  let delivery: Delivery | undefined
  let left: string[] = []
  try {
    try {
      delivery = await prepareDelivery({
        config,
        home,
        instance: plan.instance,
        policy,
        args: plan.args,
        attach,
        incognito,
        cwd: plan.cwd,
        background,
        ...(plan.resumedSession ? { resumedSession: plan.resumedSession } : {}),
      })
    } catch (error) {
      if (error instanceof UserError) throw error
      throw new UserError(`Could not prepare the session: ${(error as Error).message}`, 1)
    }
    for (const text of delivery.notes) note(text)
    const code = await runClaude({
      claude,
      args: withDefaultFlags(delivery.args, plan.args),
      env: { ...plan.env, ...delivery.env },
      cwd: plan.cwd,
    })
    // `claude` is back. An incognito session cannot have gone to the
    // background, so it has ended. Any other may run on there.
    if (!incognito) {
      const running = await leftRunning(
        home,
        loadConfig(home, shell),
        delivery.launch.id,
        listBackgroundWith(shell, cwd),
        policy.plugin && policy.hooks,
      )
      if (running === 'unknown') {
        left = loadLaunch(home, delivery.launch.id)?.jobs ?? []
        note(
          `Claude Code could not say whether the session still runs in the background, so what it has attached is kept. To step back in: ${COMMAND} ${plan.instance.name} ${ATTACH_COMMAND} ${left[0] ?? '<id>'}`,
        )
      } else if (running.length > 0) {
        left = running.map((session) => session.id)
        note(backgroundLine(plan.instance.name, left))
      }
    }
    return { code, background: left }
  } finally {
    // What a launch staged lives as long as its session does.
    if (left.length === 0) delivery?.cleanup()
    if (incognito) {
      try {
        const kept = await endIncognito(home, plan.instance, shell, cwd, interactive, note)
        // A discarded session leaves no record of its launch either.
        if (!kept && delivery) forgetLaunch(home, delivery.launch.id)
      } finally {
        unlock()
      }
    }
  }
}

/** The instance's policy, checked again when it is missing or old. A folder that is not there yet is not asked. */
async function policyFor(
  home: string,
  instance: Instance,
  shell: Env,
  claude: string,
  note: (text: string) => void,
): Promise<Policy> {
  const neutral = existsSync(home) ? home : tmpdir()
  const version = (await claudeVersion(shell, neutral)) ?? ''
  if (!existsSync(instance.configDir)) return assumedPolicy(version)
  if (instance.policy && !policyIsStale(instance.policy, version, new Date()))
    return instance.policy
  note(`Checking what instance "${instance.name}" allows. This takes a moment, once a week.`)
  try {
    const policy = await checkPolicy(instance, shell, home, claude, version, instance.policy)
    saveConfig(home, changeInstance(loadConfig(home, shell), instance.name, { policy }, home))
    return policy
  } catch {
    return instance.policy ?? assumedPolicy(version)
  }
}

/**
 * After an incognito session: keep its transcript under the instance, or not.
 * The folder is wiped after either answer. Without an answer, because the
 * question was closed or cut off, nothing is wiped: the session stays in the
 * incognito folder until the next incognito session of the instance starts.
 *
 * @returns true when the conversation still exists somewhere
 */
async function endIncognito(
  home: string,
  instance: Instance,
  shell: Env,
  cwd: string,
  interactive: boolean,
  note: (text: string) => void,
): Promise<boolean> {
  const folder = incognitoFolder(home, instance.name)
  const sessions = incognitoSessions(folder)
  if (sessions.length === 0) {
    wipeIncognito(folder)
    return false
  }
  const answer = interactive
    ? await askChoice(
        {
          title: 'The incognito session has ended. Keep its conversation?',
          subtitle: [
            `Saved, it goes under instance "${instance.name}", where you can resume it or attach it to another session.`,
            'Deleted, it is gone. Either way, the incognito folder is emptied now.',
          ],
          options: [
            { key: 'discard', label: 'Delete the conversation' },
            { key: 'save', label: `Save it to ${tildePath(instance.configDir, shell)}` },
          ],
        },
        shell,
        cwd,
      )
    : 'discard'
  if (answer === null) {
    note(
      `No answer, so nothing was deleted yet. The conversation is in ${tildePath(folder, shell)} until the next incognito session of "${instance.name}" starts.`,
    )
    return true
  }
  let kept = false
  try {
    if (answer === 'save') {
      for (const session of saveIncognitoSessions(folder, instance)) {
        kept = true
        note(`Saved. Resume it with: ${COMMAND} --resume ${session.sessionId.slice(0, 8)}`)
      }
    } else if (!interactive) {
      note('The incognito session was discarded.')
    }
  } finally {
    wipeIncognito(folder)
  }
  return kept
}
