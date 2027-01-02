import type { ComputerUseAction, ComputerUseInput } from '@layernorm/overlay-agent-bridge-protocol'

/**
 * `computer_use` on a cloud Computer, which has a screen but no list of controls. All actions go to its driver in one
 * command, which answers with a new picture, so a list costs one trip however long it is.
 */

/** xdotool's names for the keys `computer_use` knows. Cmd is Ctrl there, as it is in the apps themselves. */
const KEYS: Record<string, string> = {
  return: 'Return', enter: 'Return', escape: 'Escape', esc: 'Escape', tab: 'Tab', space: 'space', backspace: 'BackSpace', delete: 'Delete',
  forwarddelete: 'Delete', del: 'Delete', left: 'Left', right: 'Right', up: 'Up', down: 'Down', arrowleft: 'Left', arrowright: 'Right',
  arrowup: 'Up', arrowdown: 'Down', home: 'Home', end: 'End', pageup: 'Prior', pagedown: 'Next', plus: 'plus', minus: 'minus',
  cmd: 'ctrl', command: 'ctrl', meta: 'ctrl', ctrl: 'ctrl', control: 'ctrl', shift: 'shift', alt: 'alt', option: 'alt', opt: 'alt', super: 'super',
}

export function cloudKeys(keys: string): string[] {
  return keys.trim().split(/\s+/).map(chord => (chord === '+' ? ['plus'] : chord.replace('++', '+plus').split('+'))
    .map((name) => {
      const known = KEYS[name.toLowerCase().replaceAll('_', '')]
      return known ?? (/^f\d{1,2}$/i.test(name) ? name.toUpperCase() : name)
    }).join('+'))
}

type DriverAction = Record<string, unknown> & { command: string }

const NO_CONTROLS = 'A cloud Computer has no list of controls. Use x and y from the picture'

/** The driver's commands for one action, or why it can't be done there. */
export function cloudDriverActions(action: ComputerUseAction): DriverAction[] | { problem: string } {
  const at = action.x !== undefined && action.y !== undefined ? { x: Math.round(action.x), y: Math.round(action.y) } : null
  const holding = action.holding ? { holding: cloudKeys(action.holding)[0] } : {}
  if (action.ref || action.name) return { problem: `${NO_CONTROLS}.` }
  switch (action.do) {
    case 'click': return [{ command: 'click', ...at, button: action.button ?? 'left', count: action.count ?? 1, ...holding }]
    case 'move': return [{ command: 'move', ...at }]
    case 'type': return [...(at ? [{ command: 'click', ...at }] : []), { command: 'type', text: action.text }]
    case 'key': return cloudKeys(action.keys ?? '').map(keys => ({ command: 'key', keys, ...(action.ms ? { ms: action.ms } : {}) }))
    case 'scroll': return [{ command: 'scroll', ...at, direction: action.direction, amount: action.amount ?? 5, ...holding }]
    case 'drag': return [{ command: 'drag', path: action.path?.map(point => ({ x: Math.round(point.x), y: Math.round(point.y) })), ...holding }]
    case 'wait': return action.text === undefined ? [{ command: 'wait', ms: action.ms ?? 0 }] : { problem: 'On a cloud Computer, wait needs ms.' }
    default: return { problem: `${NO_CONTROLS}, with click, type and key.` }
  }
}

export type CloudUseResult = { success: boolean; error?: string; text: string; width: number; height: number; image: Uint8Array; mediaType: string }

/** Runs a `computer_use` call. `ask` holds clicks on what looks like sending or deleting until they are confirmed. */
export async function runCloudComputerUse(
  input: ComputerUseInput,
  options: { ask: boolean; run: (command: string, args: Record<string, unknown>) => Promise<Record<string, unknown>> },
): Promise<CloudUseResult> {
  const actions = input.actions ?? [], commands: DriverAction[] = [], ends: number[] = []
  let problem: string | null = null
  for (const action of actions) {
    const translated = cloudDriverActions(action)
    if ('problem' in translated) { problem = translated.problem; break }
    commands.push(...translated)
    ends.push(commands.length)
  }
  const result = await options.run('use', { actions: commands, confirm: !options.ask || input.confirm === true })
  const { image, width, height } = result
  if (!(image instanceof Uint8Array) || typeof width !== 'number' || typeof height !== 'number') throw new Error('The picture of the screen was incomplete.')
  const failure = result.failure as { code?: string; message?: string } | null | undefined
  const done = failure ? ends.filter(end => end <= Number(result.done)).length : ends.length
  const why = failure?.message ?? problem
  const left = actions.length - done - 1
  return {
    success: !why, ...(why ? { error: failure?.code ?? 'not_available_here' } : {}),
    text: [
      ...actions.slice(0, done).map((action, index) => `${index + 1}. ${action.do}: done.`),
      why ? `${done + 1}. ${actions[done]?.do}: not done. ${why}${left > 0 ? ` The ${left} after it ${left === 1 ? 'was' : 'were'} not done either.` : ''}` : '',
      `The cloud Computer's screen, ${width} by ${height} pixels.${input.app && input.app.toLowerCase() !== 'screen' ? ' To open an app there, start it with computer_exec.' : ''}`,
    ].filter(Boolean).join('\n'),
    width, height, image, mediaType: result.mediaType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
  }
}
