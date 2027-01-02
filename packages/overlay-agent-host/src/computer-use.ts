import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  COMPUTER_USE_SCREEN,
  computerNameLooksRisky,
  computerUseDriverSchema,
  type ComputerUseAction,
} from '@layernorm/overlay-agent-bridge-protocol'
import { ComputerHelperProcess, computerHelperPath, type ComputerHelper, type HelperEvent } from './computer-helper.js'
import { LocalToolFailure } from './local-tools-errors.js'

type Node = { depth: number; role: string; name: string; value?: string; states?: string[]; ref?: string }
type Window = { id: number; app: string; bundle: string; title: string; width: number; height: number; onScreen: boolean; others: Array<{ id: number; title: string }> }
type Picture = { width: number; height: number; imageBase64: string; mediaType: string }
type Look = { window?: Window; nodes?: Node[]; hidden?: number; cut?: boolean; picture?: Picture; hiddenWindow?: boolean }
type Act = { method: string; changed: boolean; text?: string; focus?: number }

/** One person's request, from their message until the agent is done. */
type Task = {
  id: string
  /** Where the last call left off. */
  app?: string
  window?: number
  /** The person's answer to using their real pointer and keyboard. */
  full: 'unasked' | 'allowed' | 'denied'
  stopped: boolean
  /** What the agent last read in each window, so the next answer holds only what changed. */
  seen: Map<number, string[]>
  /** Names of the controls it has been shown. */
  names: Map<string, string>
  /** Actions in a row that an app ignored in the background. */
  ignored: number
}

const FIND_MS = 3_000
const WAIT_TEXT_MS = 10_000
const ASK_MS = 30_000
/** One call stops starting new actions after this, so its answer always arrives in time. */
const BUDGET_MS = 50_000
const IDLE_MS = 45_000
const DONE_TASKS_KEPT = 20
const MAX_TEXT = 24_000
/** A window with fewer controls than this is drawn by its app, so only a picture shows what is in it. */
const SPARSE = 4

export type ComputerUseTimes = { find: number; waitText: number; ask: number; budget: number; idle: number; poll: number }
const TIMES: ComputerUseTimes = { find: FIND_MS, waitText: WAIT_TEXT_MS, ask: ASK_MS, budget: BUDGET_MS, idle: IDLE_MS, poll: 120 }

/**
 * `computer_use` on a Mac. The helper (`native/`) knows how to read, press and draw; this decides what to do with it:
 * which window an action is for, when an app needs the real pointer, when to stop a list early, and what to report.
 */
export class ComputerUse {
  private readonly helper: ComputerHelper
  private readonly times: ComputerUseTimes
  private readonly tasks = new Map<string, Task>()
  private readonly stops = new Set<(task: string) => void>()
  private readonly waiting = new Set<(event: HelperEvent) => void>()
  private readonly memory: string
  private needsPointer: Promise<Set<string>> | null = null
  private current: Task | null = null
  /** The task the helper last began, which its Stop button is about. */
  private begun: Task | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private idle: NodeJS.Timeout | null = null
  private askedPermissions = false

  constructor(options: { stateDirectory: string; helper: ComputerHelper; times?: Partial<ComputerUseTimes> }) {
    this.helper = options.helper
    this.times = { ...TIMES, ...options.times }
    this.memory = join(options.stateDirectory, 'local-tools', 'computer-use.json')
    this.helper.onEvent(event => this.hear(event))
  }

  /** Called with the task when the person presses Stop or Esc. */
  onStop(listener: (task: string) => void): () => void {
    this.stops.add(listener)
    return () => { this.stops.delete(listener) }
  }

  private hear(event: HelperEvent): void {
    const task = this.begun
    if (task && event === 'stop') {
      task.stopped = true
      for (const listener of this.stops) listener(task.id)
    }
    // Also counts when the answer comes after the call stopped waiting for it.
    if (task && event === 'allow') task.full = 'allowed'
    if (task && event === 'deny') task.full = 'denied'
    for (const listener of [...this.waiting]) listener(event)
  }

  /** Waits for one of these events. Returns null when none came in time. */
  private async event(wanted: HelperEvent[], timeoutMs: number, signal?: AbortSignal): Promise<HelperEvent | null> {
    return await new Promise((resolve) => {
      const done = (event: HelperEvent | null) => {
        clearTimeout(timer)
        this.waiting.delete(listener)
        signal?.removeEventListener('abort', aborted)
        resolve(event)
      }
      const listener = (event: HelperEvent) => { if (wanted.includes(event)) done(event) }
      const aborted = () => done(null)
      const timer = setTimeout(() => done(null), timeoutMs)
      this.waiting.add(listener)
      signal?.addEventListener('abort', aborted, { once: true })
    })
  }

  /** One call at a time: there is one screen, whoever asks. */
  async run(args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const parsed = computerUseDriverSchema.safeParse(args)
    if (!parsed.success) throw new LocalToolFailure('invalid_input', parsed.error.issues.map(issue => issue.message).join(' ').slice(0, 500))
    const turn = this.queue.then(async () => {
      signal?.throwIfAborted()
      if (this.idle) clearTimeout(this.idle)
      const stop = () => { void this.helper.call('show', { stop: true, phase: 'idle' }).catch(() => undefined); this.begun = null }
      signal?.addEventListener('abort', stop, { once: true })
      try { return await new Call(this, parsed.data, signal).run() } catch (error) {
        if (error instanceof LocalToolFailure && error.code === 'permission_required' && !this.askedPermissions) {
          this.askedPermissions = true
          await this.helper.call('permissions', { ask: true }).catch(() => undefined)
        }
        throw error
      } finally {
        signal?.removeEventListener('abort', stop)
        this.idle = setTimeout(() => void this.hide(), this.times.idle)
        this.idle.unref()
      }
    })
    this.queue = turn.catch(() => undefined)
    return await turn
  }

  /** The task is over: say so for a moment, or just clear the screen. */
  async end(id: string, options: { result?: string } = {}): Promise<void> {
    const task = this.tasks.get(id)
    if (!task) return
    this.tasks.delete(id)
    if (this.current === task) this.current = null
    if (this.begun !== task) return
    this.begun = null
    if (!task.stopped) await this.helper.call('show', options.result ? { phase: 'done', result: options.result } : { phase: 'idle' }).catch(() => undefined)
  }

  async stop(): Promise<void> {
    if (this.idle) clearTimeout(this.idle)
    this.begun = null
    this.helper.stop()
  }

  private async hide(): Promise<void> {
    if (!this.begun) return
    this.begun = null
    await this.helper.call('show', { phase: 'idle' }).catch(() => undefined)
  }

  // What one call uses.

  task(id: string): Task {
    let task = this.tasks.get(id)
    if (!task) {
      task = { id, full: 'unasked', stopped: false, seen: new Map(), names: new Map(), ignored: 0 }
      this.tasks.set(id, task)
      if (this.tasks.size > DONE_TASKS_KEPT) this.tasks.delete(this.tasks.keys().next().value!)
    }
    this.current = task
    return task
  }

  get timing(): ComputerUseTimes { return this.times }

  async ask(method: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> { return await this.helper.call(method, args) }

  async show(task: Task, state: Record<string, unknown>): Promise<void> {
    const begin = this.begun !== task
    this.begun = task
    await this.helper.call('show', { ...state, ...(begin ? { begin: true } : {}) })
  }

  /** Asks the person for their pointer and keyboard, once per task. */
  async requireFull(task: Task, app: string, signal?: AbortSignal): Promise<void> {
    if (task.full === 'unasked') {
      const answer = this.event(['allow', 'deny', 'stop'], this.times.ask, signal)
      await this.show(task, { phase: 'asking', app })
      await answer
    }
    signal?.throwIfAborted()
    if (task.stopped) throw stoppedByPerson()
    // Read again: the answer arrived while this waited.
    const full = task.full as Task['full']
    if (full === 'denied') {
      throw new LocalToolFailure('full_control_denied', `${app} only works with the real pointer and keyboard, and the person said not now. Don't try ${app} this way again in this task. Do what you can without it and say what is left.`)
    }
    if (full !== 'allowed') {
      throw new LocalToolFailure('waiting_for_person', `${app} only works with the real pointer and keyboard. Overlay asked the person to allow that and is still waiting. Call again to keep waiting, or go on with something else.`)
    }
  }

  async resumed(signal?: AbortSignal): Promise<boolean> {
    return await this.event(['resumed', 'stop'], this.times.ask, signal) === 'resumed'
  }

  async pointerApps(): Promise<Set<string>> {
    this.needsPointer ??= readFile(this.memory, 'utf8')
      .then(text => new Set<string>((JSON.parse(text) as { needsPointer?: string[] }).needsPointer ?? []))
      .catch(() => new Set<string>())
    return await this.needsPointer
  }

  /** Remembers an app that ignored background input but answered to the real pointer. */
  async rememberPointerApp(bundle: string): Promise<void> {
    const apps = await this.pointerApps()
    if (!bundle || apps.has(bundle)) return
    apps.add(bundle)
    await mkdir(dirname(this.memory), { recursive: true })
      .then(() => writeFile(this.memory, `${JSON.stringify({ needsPointer: [...apps].sort() })}\n`))
      .catch(() => undefined)
  }
}

/** One `computer_use` call. */
class Call {
  private readonly task: Task
  private readonly screen: boolean
  private readonly startedAt = Date.now()
  private window?: Window
  /** Uses the real pointer for the rest of this call. */
  private real = false
  private readonly notes: string[] = []
  private usedPoints = false
  private moved = false

  constructor(private readonly owner: ComputerUse, private readonly input: ReturnType<typeof computerUseDriverSchema.parse>, private readonly signal?: AbortSignal) {
    this.task = owner.task(input.task ?? 'default')
    this.screen = input.app?.toLowerCase() === COMPUTER_USE_SCREEN || (!input.app && !input.window && this.task.app === COMPUTER_USE_SCREEN)
  }

  async run(): Promise<Record<string, unknown>> {
    if (this.task.stopped) throw stoppedByPerson()
    const actions = this.input.actions ?? []
    if (this.screen) { this.task.app = COMPUTER_USE_SCREEN; this.task.window = undefined; this.real = true } else if (!await this.find()) return await this.list()
    await this.announce()
    let failure: LocalToolFailure | null = null
    for (const [index, action] of actions.entries()) {
      try {
        if (Date.now() - this.startedAt > this.owner.timing.budget) throw new LocalToolFailure('out_of_time', 'This call ran long, so the rest was left. Send the remaining actions again.')
        if (this.moved && (action.ref || action.x !== undefined || action.path)) throw new LocalToolFailure('new_window', 'The step before it opened another window, so this one was left. Use the state below.')
        this.notes.push(`${index + 1}. ${describe(action, this.task)}: ${await this.act(action, index < actions.length - 1)}`)
      } catch (error) {
        this.signal?.throwIfAborted()
        if (!(error instanceof LocalToolFailure) || this.task.stopped) throw this.task.stopped ? stoppedByPerson() : error
        failure = error
        const left = actions.length - index - 1
        this.notes.push(`${index + 1}. ${describe(action, this.task)}: not done. ${error.message}${left ? ` The ${left} after it ${left === 1 ? 'was' : 'were'} not done either.` : ''}`)
        break
      }
    }
    return await this.report(actions.length, failure)
  }

  private async find(): Promise<boolean> {
    const { app, window } = this.input
    const wanted = window ? { window } : app ? { app } : this.task.window ? { window: this.task.window } : null
    if (!wanted) return false
    try { this.use(await this.owner.ask('find', wanted) as unknown as Window) } catch (error) {
      // The window it used last may have closed by itself.
      if (window || app || !(error instanceof LocalToolFailure) || error.code !== 'window_closed' || !this.task.app) throw error
      this.use(await this.owner.ask('find', { app: this.task.app }) as unknown as Window)
    }
    return true
  }

  private use(window: Window): void {
    if (this.task.app !== window.app) this.task.ignored = 0
    this.window = window
    this.task.app = window.app
    this.task.window = window.id
  }

  private async list(): Promise<Record<string, unknown>> {
    const { apps = [], displays } = await this.owner.ask('list') as { apps?: Array<{ name: string; active: boolean; windows: Array<{ id: number; title: string }> }>; displays?: number }
    return {
      success: true,
      text: [
        'Open apps and their windows. Call again with app.',
        ...apps.map(app => `${app.name}${app.active ? ' (in front)' : ''}${app.windows.length ? `: ${app.windows.map(window => `"${window.title}" (window ${window.id})`).join(', ')}` : ''}`),
        `${displays ?? 1} display${displays === 1 ? '' : 's'}.`,
      ].join('\n').slice(0, MAX_TEXT),
    }
  }

  private async announce(step?: string): Promise<void> {
    // Looking at the whole screen takes nothing from the person, so it isn't shown as control.
    const full = this.real && this.task.full === 'allowed'
    if (this.screen && !full) return
    await this.owner.show(this.task, {
      phase: full ? 'full' : 'background', app: this.screen ? 'your screen' : this.window!.app, intent: this.input.intent ?? 'Working', ...(step ? { step } : {}),
    })
  }

  /** `more` says another action follows, so the helper needn't wait for the window to come to rest. */
  private async act(action: ComputerUseAction, more: boolean): Promise<string> {
    this.signal?.throwIfAborted()
    if (action.do === 'wait') return await this.wait(action)
    if (this.screen && (action.ref || action.name || action.menu)) throw new LocalToolFailure('invalid_input', `"${COMPUTER_USE_SCREEN}" has no controls. Use x and y, or name the app instead.`)
    const ref = action.name ? await this.locate(action.name, action.role) : action.ref
    this.holdRisky(action, ref)
    if (action.x !== undefined || action.path) this.usedPoints = true
    if (!this.real && this.window && (await this.owner.pointerApps()).has(this.window.bundle)) this.real = true
    if (this.real) {
      await this.owner.requireFull(this.task, this.window?.app ?? 'The screen', this.signal)
      await this.announce()
    }
    const { name: _name, role: _role, ...rest } = action
    void _name; void _role
    const sent = { ...rest, ...(ref ? { ref } : {}) }
    let result = await this.send(sent, more)
    if (action.do === 'read') return result.text ? `\n${result.text}` : 'it has no text.'
    if (result.method === 'window' && action.do !== 'scroll' && action.do !== 'move') result = await this.retryForReal(result, sent, more)
    if (result.focus) {
      this.use(await this.owner.ask('find', { window: result.focus }) as unknown as Window)
      this.moved = true
      await this.announce()
      return `done. It opened "${this.window!.title}".`
    }
    return result.changed || action.do === 'move' ? 'done.' : 'done, but nothing visible changed.'
  }

  /** What the helper looks at or acts on: this window, or a display. */
  private get target(): Record<string, unknown> { return this.window ? { window: this.window.id } : { display: this.input.display ?? 1 } }

  private async send(action: Record<string, unknown>, more: boolean): Promise<Act> {
    try {
      return await this.owner.ask('act', { ...this.target, real: this.real, ...(more ? { more } : {}), action }) as unknown as Act
    } catch (error) {
      if (!(error instanceof LocalToolFailure) || error.code !== 'person_active') throw error
      const back = await this.owner.resumed(this.signal)
      throw new LocalToolFailure('person_active', back
        ? 'The person used their mouse or keyboard, then let go. Look at the state below and go on from there.'
        : 'The person is using their computer. Call again in a moment to go on.')
    }
  }

  /** An app that ignores events sent to its window, such as many games, only reacts to the real pointer and keyboard. */
  private async retryForReal(result: Act, action: Record<string, unknown>, more: boolean): Promise<Act> {
    this.task.ignored = result.changed ? 0 : this.task.ignored + 1
    if (this.task.ignored < 2 || this.task.full === 'denied') return result
    this.task.ignored = 0
    await this.owner.requireFull(this.task, this.window!.app, this.signal)
    this.real = true
    await this.announce()
    const again = await this.send(action, more)
    if (again.changed) await this.owner.rememberPointerApp(this.window!.bundle)
    return again
  }

  /** In Ask mode a control named like sending or deleting needs `confirm`, which shows the person what it is about. */
  private holdRisky(action: ComputerUseAction, ref?: string): void {
    if (!this.input.ask || this.input.confirm || !['click', 'select', 'menu'].includes(action.do)) return
    const name = [action.name ?? (ref ? this.task.names.get(ref) : undefined), action.option, action.menu?.at(-1)].find(computerNameLooksRisky)
    if (name) throw new LocalToolFailure('approval_required', `"${name}" may send, post, buy or delete something. Call again with this action and confirm: true, so the person can approve it.`)
  }

  private async look(options: { controls?: boolean; picture?: boolean }): Promise<Look> {
    return await this.owner.ask('look', { ...this.target, ...options }) as Look
  }

  /** The ref of a control by its name, waiting for one that is about to appear. */
  private async locate(name: string, role?: string): Promise<string> {
    // Only an earlier step of this list can make it appear, so without one it is either here now or a moment late.
    const until = Date.now() + this.owner.timing.find / (this.notes.length ? 1 : 5)
    const known = new Set([this.window!.id, ...this.window!.others.map(window => window.id)])
    for (;;) {
      const nodes = ((await this.look({ controls: true })).nodes ?? []).filter(node => node.ref)
      const found = matching(nodes, name, role)
      if (found.length === 1) return found[0]!.ref!
      if (found.length > 1) throw new LocalToolFailure('ambiguous', `${found.length} controls match "${name}": ${found.slice(0, 8).map(node => line(node).trim()).join('; ')}. Use one's ref.`)
      if (Date.now() > until) throw new LocalToolFailure('not_found', `There is no control called "${name}" here now.`)
      // It may be in a window that the step before this one is only now opening.
      const front = await this.owner.ask('find', { app: this.window!.app }).catch(() => null) as Window | null
      if (front && !known.has(front.id)) { known.add(front.id); this.use(front); this.moved = true; continue }
      await delay(this.owner.timing.poll, undefined, { signal: this.signal })
    }
  }

  private async wait(action: ComputerUseAction): Promise<string> {
    if (action.text === undefined) {
      await delay(action.ms ?? 0, undefined, { signal: this.signal })
      return 'done.'
    }
    if (!this.window) throw new LocalToolFailure('invalid_input', 'On the whole screen, wait needs ms.')
    const wanted = action.text.toLowerCase(), until = Date.now() + (action.ms ?? this.owner.timing.waitText)
    for (;;) {
      const nodes = (await this.look({ controls: true })).nodes ?? []
      if (nodes.some(node => `${node.name}\n${node.value ?? ''}`.toLowerCase().includes(wanted))) return 'it is there.'
      if (Date.now() > until) throw new LocalToolFailure('not_found', `"${action.text}" did not appear.`)
      await delay(this.owner.timing.poll, undefined, { signal: this.signal })
    }
  }

  /** What happened, and what the window shows now. */
  private async report(count: number, failure: LocalToolFailure | null): Promise<Record<string, unknown>> {
    const { look, trouble } = await this.lookAfter(count)
    if (look.window) this.use(look.window)
    const { picture } = look
    return {
      success: !failure, ...(failure ? { error: failure.code } : {}),
      app: this.screen ? 'the screen' : this.window?.app, text: this.words(look, trouble, count === 0),
      ...(picture ? { width: picture.width, height: picture.height, mediaType: picture.mediaType, imageBase64: picture.imageBase64 } : {}),
    }
  }

  private async lookAfter(count: number): Promise<{ look: Look; trouble: string }> {
    try {
      const picture = this.screen || this.input.picture === true || this.usedPoints
      const look = await this.look(this.screen ? { picture } : { controls: true, picture })
      const few = (look.nodes ?? []).filter(node => node.ref || node.role === 'text').length < SPARSE
      if (picture || !few) return { look, trouble: '' }
      return { look: { ...look, picture: (await this.look({ picture: true }).catch(() => null))?.picture }, trouble: '' }
    } catch (error) {
      this.signal?.throwIfAborted()
      if (!(error instanceof LocalToolFailure) || !count) throw error
      if (error.code !== 'window_closed') return { look: {}, trouble: error.message }
      // The last action may have closed the window, which is often what it was for.
      this.task.window = undefined
      return { look: {}, trouble: 'That window is closed now. Name the app to go on.' }
    }
  }

  private words(look: Look, trouble: string, all: boolean): string {
    const { text, whole } = this.state(look, all)
    const others = whole ? (this.window?.others ?? []).slice(0, 8) : []
    const parts = [
      trouble || this.place(),
      others.length ? `Other windows: ${others.map(window => `"${window.title}" (window ${window.id})`).join(', ')}.` : '',
      look.hiddenWindow ? 'No picture: the window is minimized or set aside. Its controls still work.' : '',
      look.picture ? `The picture is ${look.picture.width} by ${look.picture.height} pixels.` : '',
      text,
    ].filter(Boolean)
    return [...this.notes, ...(this.notes.length ? [''] : []), ...parts].join('\n').trim().slice(0, MAX_TEXT)
  }

  private place(): string {
    if (this.screen) return 'The whole screen.'
    const { window } = this
    return window ? `"${window.title}" in ${window.app}, window ${window.id}${window.onScreen ? '' : ', not visible on this desktop'}.` : ''
  }

  /** The window's controls, or only the lines that changed since the agent last read them. */
  private state(look: Look, all: boolean): { text: string; whole: boolean } {
    if (!look.nodes || !this.window) return { text: '', whole: true }
    for (const node of look.nodes) if (node.ref) this.task.names.set(node.ref, node.name)
    const lines = look.nodes.map(line), before = this.task.seen.get(this.window.id)
    this.task.seen.set(this.window.id, lines)
    const more = [look.hidden ? `${look.hidden} more are scrolled out of sight.` : '', look.cut ? 'The list was cut short.' : ''].filter(Boolean)
    if (before && !all) {
      const added = without(lines, before), gone = without(before, lines)
      if (!added.length && !gone.length) return { text: 'Its controls are as before.', whole: false }
      if (added.length + gone.length < lines.length * 0.6) {
        return { text: ['Changed since you last looked (+ new, - gone):', ...gone.map(text => `- ${text.trim()}`), ...added.map(text => `+ ${text.trim()}`), ...more].join('\n'), whole: false }
      }
    }
    return { text: [...lines, ...more].join('\n'), whole: true }
  }
}

function stoppedByPerson(): LocalToolFailure {
  return new LocalToolFailure('stopped_by_person', 'The person pressed Stop. Don’t use their computer any more in this task, and say where it stands.')
}

function line(node: Node): string {
  return `${'  '.repeat(Math.min(node.depth, 12))}${node.role}${node.name ? ` "${node.name}"` : ''}${node.value ? ` = "${node.value}"` : ''}`
    + `${node.states?.length ? ` (${node.states.join(', ')})` : ''}${node.ref ? ` ${node.ref}` : ''}`
}

/** Lines of `list` that `other` doesn't have, counting repeats. */
function without(list: string[], other: string[]): string[] {
  const left = new Map<string, number>()
  for (const text of other) left.set(text, (left.get(text) ?? 0) + 1)
  return list.filter((text) => {
    const count = left.get(text) ?? 0
    if (count) left.set(text, count - 1)
    return !count
  })
}

/** The best matches for a name: the same, then starting with it, then containing it. Enabled ones come first. */
export function matching(nodes: Node[], name: string, role?: string): Node[] {
  const clean = (text: string) => text.toLowerCase().replace(/[…]|\.\.\./g, '').replace(/\s+/g, ' ').trim()
  const wanted = clean(name), kind = role?.toLowerCase()
  const candidates = nodes.filter(node => !kind || node.role.toLowerCase() === kind || node.role.toLowerCase().includes(kind))
  for (const test of [(text: string) => text === wanted, (text: string) => text.startsWith(wanted), (text: string) => text.includes(wanted)]) {
    const found = candidates.filter(node => node.name && test(clean(node.name)))
    const enabled = found.filter(node => !node.states?.includes('disabled'))
    if (found.length) return enabled.length ? enabled : found
  }
  return []
}

function describe(action: ComputerUseAction, task: Task): string {
  const named = action.name ?? (action.ref ? task.names.get(action.ref) : undefined)
  const where = named ? ` "${named}"` : action.ref ? ` ${action.ref}` : action.x !== undefined ? ` ${Math.round(action.x)}, ${Math.round(action.y ?? 0)}` : ''
  const what = action.keys ? ` ${action.keys}` : action.menu ? ` ${action.menu.join(' > ')}` : action.option ? ` "${action.option}"` : ''
  return `${action.do}${what}${where}`
}

const shared = new Map<string, ComputerUse>()

/**
 * The one `ComputerUse` of this process, shared by private threads and synced runs, so the person sees one cursor and
 * two agents never act at once. Null where there is no helper.
 */
export function sharedComputerUse(stateDirectory: string, platform: NodeJS.Platform = process.platform): ComputerUse | null {
  const existing = shared.get(stateDirectory)
  if (existing) return existing
  const path = computerHelperPath(platform)
  if (!path) return null
  const created = new ComputerUse({ stateDirectory, helper: new ComputerHelperProcess(path) })
  shared.set(stateDirectory, created)
  return created
}
