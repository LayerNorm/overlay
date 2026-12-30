import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdir, readlink, rm, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computerUiNameLooksRisky, computerUiVariants, isComputerUiWindowAction, type ComputerUiAction, type ComputerUiWindowAction } from '@layernorm/overlay-agent-bridge-protocol'
import { LocalToolFailure } from './local-tools-errors.js'
import { macWindowInput, macWindowScreenshot, type MacImage, type MacWindowInput } from './local-tools-macos.js'

/**
 * `computer_ui` on a Mac: apps and windows through the accessibility tree, using agent-desktop
 * (vercel-labs/agent-desktop, Apache-2.0). Ref actions are headless: they use accessibility actions, so the pointer
 * doesn't move and the app doesn't come to the front. The binary runs as a child of the host, so macOS checks the
 * Accessibility permission of the app that started the host (Overlay Desktop).
 *
 * Trees and typed text can hold anything the person has on screen. Nothing here is logged, text is sent on stdin
 * rather than in arguments, and agent-desktop keeps its snapshots (which resolve refs) in a private folder.
 */
export type AgentDesktopPaths = { binary: string; helper?: string }

const BINARY = 'agent-desktop'
const MACOS_HELPER = 'agent-desktop-macos-helper'
const RUN_TIMEOUT_MS = 40_000
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
/** About 10k tokens: enough for a window, small enough to send. A bigger tree is cut and says how to narrow it. */
const MAX_TEXT_CHARS = 40_000
const FIND_LIMIT = 40
const MAX_PICTURES = 20
/** Shown beside agent-desktop's cursor while the agent works. */
const CURSOR_LABEL = 'Overlay'
const SESSION_RETRY_MS = 10 * 60_000

const PERMISSION_MESSAGE = 'Overlay needs the Accessibility permission on this computer to read and use apps. Ask the user to allow Overlay in '
  + 'System Settings → Privacy & Security → Accessibility.'

async function executable(path: string): Promise<boolean> {
  try { await access(path, constants.X_OK); return true } catch { return false }
}

/**
 * Overlay Desktop puts the binary and its helper beside the bundled host. An npm install of the host finds them in the
 * pinned `agent-desktop` package instead.
 */
export async function findAgentDesktop(platform: NodeJS.Platform = process.platform, arch: string = process.arch): Promise<AgentDesktopPaths | null> {
  if (platform !== 'darwin') return null
  const here = dirname(fileURLToPath(import.meta.url))
  const bundled = join(here, BINARY)
  if (await executable(bundled)) {
    const helper = join(here, MACOS_HELPER)
    return { binary: bundled, ...(await executable(helper) ? { helper } : {}) }
  }
  let packageRoot: string
  try { packageRoot = dirname(createRequire(import.meta.url).resolve('agent-desktop/package.json')) } catch { return null }
  const binary = join(packageRoot, 'bin', `${BINARY}-darwin-${arch}`)
  if (!(await executable(binary))) return null
  const helper = join(packageRoot, 'bin', `${MACOS_HELPER}-darwin-${arch}`)
  return { binary, ...(await executable(helper) ? { helper } : {}) }
}

type Envelope = { ok?: unknown; data?: unknown; error?: { code?: unknown; message?: unknown; details?: unknown; disposition?: unknown } }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A short, single-line rendering of on-screen text: quotes, escapes and a length cap. */
function quoted(value: unknown, max = 200): string {
  const text = String(value)
  return JSON.stringify(text.length > max ? `${text.slice(0, max)}…` : text)
}

/** What the host does itself in one window: a picture by window number, and mouse and keyboard input. */
export type MacWindows = { capture: (windowNumber: number) => Promise<MacImage>; input: (input: MacWindowInput) => Promise<void> }

type WindowAction = Extract<ComputerUiAction, { action: ComputerUiWindowAction }>
type WithoutTarget<Input> = Input extends unknown ? Omit<Input, 'pid' | 'windowNumber' | 'left' | 'top'> : never
type WindowInput = WithoutTarget<MacWindowInput>

type Rect = { x: number; y: number; width: number; height: number }
type WindowInfo = { id: string; app: string; title: string; bounds: Rect | null; visible: boolean; focused: boolean; accessible: boolean; pid: number }

/** Finds agent-desktop once and keeps one `LocalDesktopUi` for everything that shares a state folder. */
export class SharedDesktopUi {
  private ui?: Promise<LocalDesktopUi | null>

  constructor(
    private readonly stateDirectory: string,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly paths?: AgentDesktopPaths | null,
    private readonly mac?: MacWindows,
  ) {}

  /** agent-desktop on a Mac, or null where there is none. */
  get(): Promise<LocalDesktopUi | null> {
    this.ui ??= (async () => {
      if (this.platform !== 'darwin') return null
      const paths = this.paths === undefined ? await findAgentDesktop(this.platform) : this.paths
      return paths ? new LocalDesktopUi(paths, join(this.stateDirectory, 'local-tools', 'agent-desktop'), this.mac) : null
    })()
    return this.ui
  }

  async stop(): Promise<void> {
    await (await this.ui?.catch(() => null))?.stop()
  }
}

/** Runs agent-desktop and its macOS helper for one action at a time. */
export class LocalDesktopUi {
  private queue: Promise<unknown> = Promise.resolve()
  /** One agent-desktop session for this host, so its cursor shows what the agent does. Never traced. */
  private session?: Promise<string | null>
  /** After a session fails to start, actions run without the cursor until this time instead of retrying each one. */
  private sessionRetryAt = 0

  private executable?: Promise<string>
  /** The latest picture of each window, which coordinates refer to. */
  private readonly pictures = new Map<string, { image: { width: number; height: number }; window: { width: number; height: number } }>()

  constructor(
    private readonly paths: AgentDesktopPaths,
    private readonly home: string,
    private readonly mac: MacWindows = { capture: macWindowScreenshot, input: macWindowInput },
  ) {}

  /**
   * agent-desktop starts its cursor renderer only when its executable is named `agent-desktop`. Overlay Desktop ships
   * it under that name; the npm package names it per platform, so the host runs it through a link with that name.
   */
  private binary(): Promise<string> {
    this.executable ??= (async () => {
      if (basename(this.paths.binary) === BINARY) return this.paths.binary
      const directory = join(this.home, 'bin')
      const link = join(directory, BINARY)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const current = await readlink(link).catch(() => null)
      if (current !== this.paths.binary) {
        await rm(link, { force: true })
        await symlink(this.paths.binary, link)
      }
      return link
    })().catch(() => this.paths.binary)
    return this.executable
  }

  /** Runs one `computer_ui` action. */
  run(args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const parsed = computerUiVariants.safeParse(args)
    if (!parsed.success) throw new LocalToolFailure('invalid_input', parsed.error.issues[0]?.message ?? 'Invalid computer_ui input.')
    // Actions on one Mac happen one at a time, so a snapshot never reads a window halfway through a change.
    const next = this.queue.then(() => this.perform(parsed.data, signal))
    this.queue = next.catch(() => undefined)
    return next
  }

  private async perform(input: ComputerUiAction, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if ((input.action === 'click' || input.action === 'toggle' || input.action === 'select') && input.confirm !== true) {
      const risky = await this.riskyLabel(input.ref, input.action === 'select' ? input.option : undefined, signal)
      if (risky !== null) {
        return heldForApproval(input.action, risky)
      }
    }
    if (isWindowAction(input)) return await this.windowAction(input, signal)
    const command = agentDesktopCommand(input)
    return command.render(await this.call(command.args, signal, command.stdin))
  }

  private async windowAction(input: WindowAction, signal?: AbortSignal): Promise<Record<string, unknown>> {
    switch (input.action) {
      case 'screenshot': return await this.screenshot(input, signal)
      case 'click_at': return await this.clickAt(input, signal)
      case 'scroll_at': {
        const { window, points: [point] } = await this.pointsIn(input.windowId, [input], signal)
        return await this.send(input.action, window, { kind: 'scroll', ...point!, direction: input.direction, amount: input.amount }, signal)
      }
      case 'drag_at': {
        const { window, points } = await this.pointsIn(input.windowId, [input, { x: input.toX, y: input.toY }], signal)
        const [from, to] = [points[0]!, points[1]!]
        const start = await this.controlAt(window, from, signal)
        if (/menu|pop.?up|combo/i.test(String(start?.role ?? ''))) throw wouldInterrupt()
        if (input.confirm !== true) {
          for (const name of [start?.name, (await this.controlAt(window, to, signal))?.name]) if (computerUiNameLooksRisky(name)) return heldForApproval(input.action, String(name))
        }
        return await this.send(input.action, window, { kind: 'drag', ...from, toX: to.x, toY: to.y }, signal)
      }
      case 'type_in': return await this.send(input.action, await this.window(input, signal), { kind: 'type', text: input.text }, signal)
      case 'press_in': return await this.send(input.action, await this.window(input, signal), { kind: 'press', keys: input.keys }, signal)
    }
  }

  /** Sends input to the window's app alone: the pointer, the keyboard and the window order stay as they are. */
  private async send(action: string, window: WindowInfo & { bounds: Rect }, input: WindowInput, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (!window.pid) throw new LocalToolFailure('desktop_driver_failed', 'The app of this window could not be read. Nothing was sent.')
    signal?.throwIfAborted()
    await this.mac.input({ pid: window.pid, windowNumber: windowNumber(window.id), left: window.bounds.x, top: window.bounds.y, ...input })
    return sent(action)
  }

  /** Turns pixels of a window's latest picture into points of the window as it is now. */
  private async pointsIn(windowId: string, pixels: Array<{ x: number; y: number }>, signal?: AbortSignal) {
    const picture = this.pictures.get(windowId)
    if (!picture) throw new LocalToolFailure('screenshot_required', 'Take a screenshot of this window first, then use coordinates from it.')
    if (pixels.some(({ x, y }) => x >= picture.image.width || y >= picture.image.height)) throw new LocalToolFailure('invalid_input', 'The point is outside the window\'s latest picture.')
    const window = await this.window({ windowId }, signal)
    if (window.bounds.width !== picture.window.width || window.bounds.height !== picture.window.height) {
      this.pictures.delete(windowId)
      throw new LocalToolFailure('stale_screenshot', 'The window changed size since its picture was taken. Nothing was done: take a new screenshot.')
    }
    // The middle of each pixel, in the window's own points.
    const points = pixels.map(({ x, y }) => ({
      x: (x + 0.5) * window.bounds.width / picture.image.width,
      y: (y + 0.5) * window.bounds.height / picture.image.height,
    }))
    return { window, points }
  }

  private async screenshot(input: { app?: string; windowId?: string }, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const window = await this.window(input, signal)
    const image = await this.mac.capture(windowNumber(window.id)).catch((error: unknown) => {
      throw window.visible || (error instanceof LocalToolFailure && error.code === 'permission_required') ? error : hiddenWindow(window)
    })
    // A window Stage Manager set aside is a thumbnail on the screen, so its points don't match its picture.
    if (!window.visible && Math.abs(image.width / image.height - window.bounds.width / window.bounds.height) > 0.02) throw hiddenWindow(window)
    this.pictures.delete(window.id)
    this.pictures.set(window.id, { image: { width: image.width, height: image.height }, window: window.bounds })
    if (this.pictures.size > MAX_PICTURES) this.pictures.delete(this.pictures.keys().next().value!)
    return {
      ...image, windowId: window.id,
      text: `${quoted(window.app)}, window ${quoted(window.title)} (windowId ${window.id}): ${image.width} by ${image.height} pixels. `
        + 'Use click_at, scroll_at or drag_at with this windowId and x and y from this picture.',
    }
  }

  /** Clicks a point of a window's latest picture. The app gets the click directly: the pointer and the window order stay as they are. */
  private async clickAt(input: { windowId: string; x: number; y: number; confirm?: boolean }, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const { window, points } = await this.pointsIn(input.windowId, [input], signal)
    const point = points[0]!
    if (input.confirm !== true) {
      const name = (await this.controlAt(window, point, signal))?.name
      if (computerUiNameLooksRisky(name)) return heldForApproval('click_at', String(name))
    }
    const data = await this.call(['mouse-click', '--window-id', window.id, '--window-xy', `${point.x.toFixed(1)},${point.y.toFixed(1)}`], signal)
      .catch(async (error: unknown) => {
        // Only after a refusal that sent nothing. agent-desktop presses a control under the point, and otherwise refuses
        // when it can't rule out that a menu or dialog opens, or when any window is on top. The Dock always counts as one:
        // it keeps a clear window over the whole display (vercel-labs/agent-desktop#1076).
        if (!(error instanceof LocalToolFailure) || error.detail?.delivery !== 'not_delivered') throw error
        // On another desktop agent-desktop never sends, so the same check decides.
        if (error.code === 'policy_denied' || !window.visible) {
          if (await this.controlAt(window, point, signal) !== null) {
            throw wouldInterrupt()
          }
        } else if (error.detail.covered !== true) throw error
        await this.send('click_at', window, { kind: 'click', ...point }, signal)
        return null
      })
    const delivery = isRecord(data) && isRecord(data.disposition) ? data.disposition.delivery : undefined
    return { ...sent('click_at'), ...(typeof delivery === 'string' ? { delivery } : {}) }
  }

  /** The window to picture or click: the one named, or an app's focused or largest one. It can be on another desktop. */
  private async window(input: { app?: string; windowId?: string }, signal?: AbortSignal): Promise<WindowInfo & { bounds: Rect }> {
    const windows = windowList(await this.call(['list-windows', ...(input.windowId ? [] : flag('--app', input.app))], signal))
    const area = (window: WindowInfo) => (window.bounds?.width ?? 0) * (window.bounds?.height ?? 0)
    const found = input.windowId
      ? windows.find((window) => window.id === input.windowId)
      : [...windows].sort((a, b) => Number(b.visible) - Number(a.visible) || Number(b.focused) - Number(a.focused) || area(b) - area(a))[0]
    if (!found) throw new LocalToolFailure('not_found', 'No such window is open. Use windows to see what is open, or launch the app.')
    if (!found.bounds || area(found) <= 0) throw new LocalToolFailure('desktop_driver_failed', 'The size of this window could not be read. Take a screenshot again.')
    return { ...found, bounds: found.bounds }
  }

  /** The smallest control at this point, null when there is none, as in a window that only draws a picture, and undefined when that can't be read. */
  private async controlAt(window: WindowInfo & { bounds: Rect }, point: { x: number; y: number }, signal?: AbortSignal): Promise<{ name: unknown; role: unknown } | null | undefined> {
    const data = await this.call(['snapshot', '-i', '--compact', '--include-bounds', '--max-depth', '50', '--window-id', window.id, '--timeout-ms', '8000'], signal)
      .catch((error: unknown) => { if (signal?.aborted) throw error; return undefined })
    if (!isRecord(data) || !isRecord(data.tree)) return undefined
    const x = window.bounds.x + point.x, y = window.bounds.y + point.y
    let best: { name: unknown; role: unknown; area: number } | null = null
    const visit = (node: unknown) => {
      if (!isRecord(node)) return
      const bounds = rect(node.bounds)
      if (typeof node.ref_id === 'string' && bounds && x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.width && y < bounds.y + bounds.height
        && (!best || bounds.width * bounds.height <= best.area)) best = { name: node.name ?? node.description, role: node.role, area: bounds.width * bounds.height }
      if (Array.isArray(node.children)) node.children.forEach(visit)
    }
    visit(data.tree)
    return best
  }

  /** The control's name when it, or the option being chosen, looks consequential. */
  private async riskyLabel(ref: string, option: string | undefined, signal?: AbortSignal): Promise<string | null> {
    if (computerUiNameLooksRisky(option)) return option!
    const data = await this.call(['get', ref, '--property', 'title'], signal)
    const name = isRecord(data) ? data.value ?? data.result ?? data.text ?? data.title : undefined
    return computerUiNameLooksRisky(name) ? String(name) : null
  }

  /**
   * The session every command runs in. Its cursor overlay draws a second, presentation-only pointer that moves to
   * each control the agent acts on, with a ripple and a label; the person's own pointer never moves. A session that
   * can't start only loses the cursor: actions run without one.
   */
  private ensureSession(signal?: AbortSignal): Promise<string | null> {
    if (!this.session && Date.now() < this.sessionRetryAt) return Promise.resolve(null)
    this.session ??= (async () => {
      await this.endLeftoverSessions(signal)
      await this.exec(['session', 'gc'], signal).catch(() => undefined)
      const started = await this.exec(['session', 'start', '--no-trace', '--name', CURSOR_LABEL], signal).catch(() => null)
      const id = isRecord(started) && typeof started.session_id === 'string' ? started.session_id : null
      if (id) await this.exec(['cursor-overlay', 'enable', '--session', id, '--label', CURSOR_LABEL], signal).catch(() => undefined)
      else { this.session = undefined; this.sessionRetryAt = Date.now() + SESSION_RETRY_MS }
      return id
    })()
    return this.session
  }

  /** A host that was killed leaves its session open, and with it a cursor process. Only this host uses this folder. */
  private async endLeftoverSessions(signal?: AbortSignal): Promise<void> {
    const listed = await this.exec(['session', 'list'], signal).catch(() => null)
    const sessions = isRecord(listed) && Array.isArray(listed.sessions) ? listed.sessions.filter(isRecord) : []
    for (const session of sessions) {
      const id = session.session_id ?? session.id
      if (typeof id === 'string' && !session.ended_at) await this.exec(['session', 'end', id], signal).catch(() => undefined)
    }
  }

  /** Removes the cursor and ends the session when the host stops. */
  async stop(): Promise<void> {
    const id = await this.session?.catch(() => null)
    this.session = undefined
    if (!id) return
    await this.exec(['cursor-overlay', 'disable', '--session', id]).catch(() => undefined)
    await this.exec(['session', 'end', '--session', id]).catch(() => undefined)
  }

  private async call(args: string[], signal?: AbortSignal, stdin?: string): Promise<unknown> {
    const id = await this.ensureSession(signal)
    try {
      return await this.exec(id ? [...args, '--session', id] : args, signal, stdin)
    } catch (error) {
      // A session agent-desktop no longer knows (cleaned up, or its folder removed): start a new one once.
      if (!id || !(error instanceof LocalToolFailure) || !/SESSION/.test(String(error.detail?.driverCode ?? ''))) throw error
      this.session = undefined
      const next = await this.ensureSession(signal)
      return await this.exec(next ? [...args, '--session', next] : args, signal, stdin)
    }
  }

  private async exec(args: string[], signal?: AbortSignal, stdin?: string): Promise<unknown> {
    await mkdir(this.home, { recursive: true, mode: 0o700 })
    const binary = await this.binary()
    const env: Record<string, string> = {
      // Only what it needs: never the host's credentials or the person's shell settings.
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      HOME: process.env.HOME ?? '',
      ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
      AGENT_DESKTOP_HOME: this.home,
      ...(this.paths.helper ? { AGENT_DESKTOP_MACOS_HELPER_PATH: this.paths.helper } : {}),
    }
    const { stdout, code } = await new Promise<{ stdout: string; code: number | null }>((resolvePromise, reject) => {
      const child = spawn(binary, args, { env: env as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'ignore'], signal, timeout: RUN_TIMEOUT_MS })
      const chunks: Buffer[] = []
      let bytes = 0
      child.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > MAX_OUTPUT_BYTES) { child.kill('SIGKILL'); return }
        chunks.push(chunk)
      })
      child.on('error', (error) => reject(error))
      child.on('close', (exitCode) => resolvePromise({ stdout: Buffer.concat(chunks).toString('utf8'), code: exitCode }))
      child.stdin.on('error', () => undefined)
      child.stdin.end(stdin ?? '')
    }).catch((error: unknown) => {
      if (signal?.aborted) throw new LocalToolFailure('expired', 'The action was stopped before it finished.')
      throw new LocalToolFailure('desktop_driver_failed', `The accessibility driver could not start: ${(error as Error).message.slice(0, 200)}`)
    })
    let envelope: Envelope
    try { envelope = JSON.parse(stdout.trim()) as Envelope } catch {
      throw new LocalToolFailure('desktop_driver_failed', `The accessibility driver did not answer (exit ${String(code)}). It may have taken too long.`)
    }
    if (isRecord(envelope) && envelope.ok === true) return envelope.data
    if (isRecord(envelope) && envelope.ok === false && isRecord(envelope.error)) throw failureFrom(envelope.error)
    throw new LocalToolFailure('desktop_driver_failed', `The accessibility driver gave an answer Overlay can't read (exit ${String(code)}).`)
  }
}

function isWindowAction(input: ComputerUiAction): input is WindowAction {
  return isComputerUiWindowAction(input.action)
}

function sent(action: string): Record<string, unknown> {
  return { success: true, text: `${action} was sent. Take a new screenshot of the window to check the result.` }
}

function wouldInterrupt(): LocalToolFailure {
  return new LocalToolFailure('would_interrupt',
    'Nothing was done: this control may open a menu or dialog, which would take the keyboard from the person. Use snapshot and refs for it (select picks a menu option), or ask the person to do this step.')
}

function heldForApproval(action: string, name: string): Record<string, unknown> {
  return {
    success: false, error: 'approval_required', label: name.slice(0, 80),
    message: `This control may send, post, buy or delete something. Call computer_ui ${action} again with confirm: true to ask the user for approval.`,
  }
}

function hiddenWindow(window: WindowInfo): LocalToolFailure {
  return new LocalToolFailure('window_hidden',
    `${quoted(window.app)} is open, but its window is minimized or set aside by Stage Manager, so macOS can't picture it or take clicks there. `
    + 'Trying again won\'t help. Ask the person once to open the window; with Stage Manager it has to be in the current group. Snapshot and refs may still work.')
}

function windowNumber(id: string): number {
  const number = /^w-(\d{1,10})$/.exec(id)?.[1]
  if (!number) throw new LocalToolFailure('invalid_input', 'windowId must come from windows.')
  return Number(number)
}

function rect(value: unknown): Rect | null {
  if (!isRecord(value)) return null
  const { x, y, width, height } = value
  return [x, y, width, height].every((entry) => typeof entry === 'number' && Number.isFinite(entry)) ? { x, y, width, height } as Rect : null
}

function windowList(data: unknown): WindowInfo[] {
  // agent-desktop answers with the list itself; builds before 1.3 wrapped it in `windows`.
  const list = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.windows) ? data.windows : []
  return list.filter(isRecord).map((window) => ({
    id: String(window.id ?? ''), app: String(window.app_name ?? window.app ?? ''), title: String(window.title ?? ''),
    bounds: rect(window.bounds), visible: window.visible !== false, focused: window.is_focused === true, accessible: window.accessible !== false,
    pid: typeof window.pid === 'number' ? window.pid : 0,
  }))
}

function scope(input: { app?: string; windowId?: string; surface?: string; root?: string }): string[] {
  return [
    ...(input.app ? ['--app', input.app] : []),
    ...(input.windowId ? ['--window-id', input.windowId] : []),
    ...(input.surface ? ['--surface', input.surface] : []),
    ...(input.root ? ['--root', input.root] : []),
  ]
}

/** `[name, value]` when the value is set, so optional flags read as one line each. */
function flag(name: string, value: string | undefined): string[] {
  return value ? [name, value] : []
}

type AgentDesktopCommand = { args: string[]; stdin?: string; render: (data: unknown) => Record<string, unknown> }

/** The agent-desktop command behind one `computer_ui` action, and how its answer is shown to the agent. */
export function agentDesktopCommand(input: Exclude<ComputerUiAction, WindowAction>): AgentDesktopCommand {
  switch (input.action) {
    case 'snapshot':
      return { args: ['snapshot', '-i', '--compact', ...scope(input), ...(input.skeleton ? ['--skeleton'] : []), '--timeout-ms', '8000'], render: snapshotResult }
    case 'find':
      return {
        args: ['find', ...scope(input), ...flag('--role', input.role), ...flag('--name', input.name), ...flag('--text', input.text),
          ...(input.exact ? ['--exact'] : []), '--limit', String(FIND_LIMIT), '--timeout-ms', '8000'],
        render: findResult,
      }
    case 'apps': return { args: ['list-apps'], render: appsResult }
    case 'windows': return { args: ['list-windows', ...flag('--app', input.app)], render: windowsResult }
    default: return actionCommand(input)
  }
}

function actionCommand(input: Exclude<ComputerUiAction, WindowAction | { action: 'snapshot' | 'find' | 'apps' | 'windows' }>): AgentDesktopCommand {
  const render = (data: unknown) => actionResult(input.action, data)
  switch (input.action) {
    case 'focus': return { args: ['focus-window', ...(input.windowId ? ['--window-id', input.windowId] : flag('--app', input.app))], render }
    // Launching doesn't bring the app to the front; `focus` does, when the agent needs it.
    case 'launch': return { args: ['launch', input.app], render }
    // Never --force: agent-desktop refuses quit shortcuts without it, and close-app is not offered.
    case 'press': return { args: ['press', input.keys, ...flag('--app', input.app), ...flag('--window-id', input.windowId)], render }
    case 'select': return { args: ['select', input.ref, input.option], render }
    case 'scroll': return { args: ['scroll', input.ref, '--direction', input.direction, '--amount', String(input.amount)], render }
    // Text goes on stdin so it never shows in the process list.
    case 'type': return { args: ['type', input.ref, '--stdin'], stdin: input.text, render }
    case 'set_value': return { args: ['set-value', input.ref, '--stdin'], stdin: input.value, render }
    default: return { args: [input.action, input.ref], render }
  }
}

/** agent-desktop's error codes, mapped to what the agent should do next. */
export function failureFrom(error: Envelope['error']): LocalToolFailure {
  const code = typeof error?.code === 'string' ? error.code : 'ACTION_FAILED'
  const disposition = isRecord(error?.disposition) ? error.disposition : {}
  const detail = {
    driverCode: code,
    ...(typeof disposition.delivery === 'string' ? { delivery: disposition.delivery } : {}),
    ...(typeof disposition.retry === 'string' ? { retry: disposition.retry } : {}),
    ...(isRecord(error?.details) && typeof error.details.covering_pid === 'number' ? { covered: true } : {}),
  }
  const original = typeof error?.message === 'string' ? error.message.slice(0, 400) : 'The action failed.'
  const mayHaveHappened = typeof disposition.delivery === 'string' && disposition.delivery !== 'not_delivered'
    ? ' It may have happened anyway: take a snapshot before trying again.' : ''
  switch (code) {
    case 'PERM_DENIED':
      return new LocalToolFailure('permission_required', PERMISSION_MESSAGE, ['accessibility'], detail)
    case 'STALE_REF': case 'SNAPSHOT_NOT_FOUND':
      return new LocalToolFailure('stale_ref', `That ref is out of date. Take a new snapshot and use its refs; never guess a replacement.${mayHaveHappened}`, [], detail)
    case 'AMBIGUOUS_TARGET': {
      const candidates = isRecord(error?.details) && Array.isArray(error.details.candidates)
        ? ` Candidates: ${error.details.candidates.slice(0, 10).map((candidate) => isRecord(candidate) ? `${String(candidate.id ?? '')} ${quoted(candidate.title ?? '', 80)}` : quoted(candidate, 80)).join(', ')}.`
        : ''
      return new LocalToolFailure('ambiguous_target', `${original} Use windows to pick one and pass its windowId.${candidates}${mayHaveHappened}`, [], detail)
    }
    case 'WINDOW_NOT_FOUND': case 'APP_NOT_FOUND':
      return new LocalToolFailure('not_found', `${original.replace(/\.$/, '')}. Use apps or windows to see what is open, or launch the app. If the app is running without a window, trying again won't help: ask the person once to open its window.`, [], detail)
    case 'POLICY_DENIED':
      return new LocalToolFailure('policy_denied', `${original} Overlay doesn't allow this action on the person's Mac.`, [], detail)
    default:
      return new LocalToolFailure(code.toLowerCase().slice(0, 60), `${original}${mayHaveHappened}`, [], detail)
  }
}

type TreeNode = Record<string, unknown>

function nodeLine(node: TreeNode, depth: number): string {
  const parts = [`${'  '.repeat(depth)}${String(node.role ?? 'element')}`]
  if (node.name !== undefined && node.name !== '') parts.push(quoted(node.name))
  if (node.value !== undefined && node.value !== '' && node.value !== node.name) parts.push(`value=${quoted(node.value)}`)
  if (node.description !== undefined && node.description !== '' && node.description !== node.name) parts.push(`(${quoted(node.description, 120)})`)
  const states = Array.isArray(node.states) ? node.states.filter((state) => typeof state === 'string') : []
  if (states.length) parts.push(`[${states.join(', ')}]`)
  if (typeof node.ref_id === 'string') parts.push(node.ref_id)
  if (typeof node.children_count === 'number' && !Array.isArray(node.children)) parts.push(`(${node.children_count} inside: snapshot with this root)`)
  if (node.subtree_truncated === true) parts.push('(cut off: snapshot with this root)')
  return parts.join(' ')
}

/** Renders a tree depth-first, one control per line, and cuts it at the text limit. */
function treeLines(root: unknown): { lines: string[]; cut: boolean } {
  const lines: string[] = []
  let size = 0
  let cut = false
  const visit = (node: unknown, depth: number) => {
    if (cut || !isRecord(node)) return
    const line = nodeLine(node, depth)
    if (size + line.length + 1 > MAX_TEXT_CHARS) { cut = true; return }
    lines.push(line); size += line.length + 1
    if (Array.isArray(node.children)) for (const child of node.children) visit(child, Math.min(depth + 1, 30))
  }
  visit(root, 0)
  return { lines, cut }
}

const EMPTY_TREE = 'No controls were found. If this app draws its own interface (a game, canvas or some Electron apps), use screenshot and click_at on this window instead.'

export function snapshotResult(data: unknown): Record<string, unknown> {
  const value = isRecord(data) ? data : {}
  const window = isRecord(value.window) ? value.window : null
  const refCount = typeof value.ref_count === 'number' ? value.ref_count : 0
  const { lines, cut } = treeLines(value.tree)
  const header = [
    `App: ${quoted(value.app ?? 'unknown')}${window ? `, window ${quoted(window.title ?? '')} (windowId ${String(window.id ?? '')})` : ''}`,
    `Snapshot ${String(value.snapshot_id ?? '')}: ${refCount} refs.`,
    ...(value.complete === false ? ['The app answered slowly, so this tree is incomplete: snapshot again, or with root for one part.'] : []),
  ]
  const footer = cut ? ['The tree was cut off here. Snapshot with root on a part of it, or with skeleton: true for a map.'] : []
  return {
    text: [...header, ...(refCount === 0 && lines.length <= 1 ? [EMPTY_TREE] : lines), ...footer].join('\n'),
    refCount, complete: value.complete !== false, ...(cut ? { truncated: true } : {}),
  }
}

export function findResult(data: unknown): Record<string, unknown> {
  const value = isRecord(data) ? data : {}
  const matches = Array.isArray(value.matches) ? value.matches.filter(isRecord) : []
  const roles = Array.isArray(value.roles_present) ? value.roles_present.filter((role) => typeof role === 'string') : []
  const text = matches.length
    ? [`Found ${matches.length}${matches.length >= FIND_LIMIT ? ' or more' : ''}:`, ...matches.map((match) => nodeLine(match, 0))].join('\n')
    : `Nothing matched.${roles.length ? ` Roles here: ${roles.slice(0, 40).join(', ')}.` : ''} Take a snapshot to see the window.`
  return { text, count: matches.length }
}

export function appsResult(data: unknown): Record<string, unknown> {
  const apps = isRecord(data) && Array.isArray(data.apps) ? data.apps.filter(isRecord) : []
  // Background agents and helpers can't be used; the person's apps are the ones with a Dock icon.
  const visible = apps.filter((app) => app.presentation === undefined || app.presentation === 'foreground')
  return { text: [`Open apps (${visible.length}):`, ...visible.map((app) => `${quoted(app.name ?? '')}${app.bundle_id ? ` ${String(app.bundle_id)}` : ''}`)].join('\n'), count: visible.length }
}

export function windowsResult(data: unknown): Record<string, unknown> {
  const windows = windowList(data)
  const lines = windows.map((window) => [
    window.id, quoted(window.app), quoted(window.title),
    ...(window.bounds ? [`${Math.round(window.bounds.width)}x${Math.round(window.bounds.height)}`] : []),
    ...(window.focused ? ['[focused]'] : []),
    ...(window.accessible ? [] : ['[no controls: use screenshot]']),
    ...(window.visible ? [] : ['[minimized or on another desktop]']),
  ].join(' '))
  return { text: [`Windows (${windows.length}):`, ...lines].join('\n'), count: windows.length }
}

export function actionResult(action: string, data: unknown): Record<string, unknown> {
  const value = isRecord(data) ? data : {}
  const disposition = isRecord(value.disposition) ? value.disposition : {}
  const surfaces = Array.isArray(value.surfaces)
    ? value.surfaces.map((surface) => isRecord(surface) ? String(surface.kind ?? surface.surface ?? surface.role ?? '') : String(surface)).filter(Boolean)
    : []
  const verb = action.replaceAll('_', ' ')
  const text = [
    disposition.delivery === 'delivered_unverified'
      ? `${verb} was sent, but the app showed no change yet. Take a snapshot to check.`
      : `${verb} done. Take a snapshot to check the result.`,
    ...(surfaces.length ? [`Now open: ${surfaces.join(', ')}. Snapshot with that surface to answer it.`] : []),
  ].join(' ')
  return { success: true, text, ...(typeof disposition.delivery === 'string' ? { delivery: disposition.delivery } : {}) }
}
