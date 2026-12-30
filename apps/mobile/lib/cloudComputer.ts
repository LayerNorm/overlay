import type { Computer } from '@overlay/workspace-contracts'
import { lastSeenLabel } from './threadPlace'

/** What a cloud computer is doing, in one line. `userId` is the person looking. */
export function cloudComputerState(computer: Computer, agentName: string | null, userId: string | undefined, now: number): string {
  if (computer.status === 'stopped') return 'Stopped'
  if (computer.status === 'provisioning') return 'Getting ready'
  if (computer.status === 'error') return 'Needs attention'
  if (computer.controlledByUserId) return computer.controlledByUserId === userId ? 'On, you’re in control' : 'On, someone else is in control'
  if (agentName && computer.lastActiveAt && now - computer.lastActiveAt < 120_000) return `On, ${agentName} is using it`
  return 'On'
}

export function cloudComputerName(computer: Computer, agentName: string | null): string {
  return computer.ownerType === 'agent' && agentName ? `${agentName}’s computer` : computer.name ?? 'Cloud computer'
}

export function lastUsedLabel(at: number | null, now: number): string {
  if (!at) return 'Not yet'
  if (now - at < 120_000) return 'Now'
  return lastSeenLabel(at, now).replace('Last seen ', '').replace(/^./, (letter) => letter.toUpperCase())
}

/** Where each symbol sits on a US keyboard: the key's code, its key code, and the symbol with and without Shift. */
const SYMBOLS: readonly (readonly [code: string, keyCode: number, plain: string, shifted: string])[] = [
  ['Digit1', 49, '1', '!'], ['Digit2', 50, '2', '@'], ['Digit3', 51, '3', '#'], ['Digit4', 52, '4', '$'], ['Digit5', 53, '5', '%'],
  ['Digit6', 54, '6', '^'], ['Digit7', 55, '7', '&'], ['Digit8', 56, '8', '*'], ['Digit9', 57, '9', '('], ['Digit0', 48, '0', ')'],
  ['Minus', 189, '-', '_'], ['Equal', 187, '=', '+'], ['BracketLeft', 219, '[', '{'], ['BracketRight', 221, ']', '}'], ['Backslash', 220, '\\', '|'],
  ['Semicolon', 186, ';', ':'], ['Quote', 222, "'", '"'], ['Backquote', 192, '`', '~'], ['Comma', 188, ',', '<'], ['Period', 190, '.', '>'],
  ['Slash', 191, '/', '?'], ['Space', 32, ' ', ' '],
]
/** What a phone writes in place of the plain mark. */
const PLAIN: Record<string, string> = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-' }
const NAMED: Record<string, number> = { Backspace: 8, Tab: 9, Enter: 13 }

type KeyPress = { key: string; code: string; keyCode: number; shiftKey: boolean }

/** The physical key press that types this, or null for something a keyboard has no key for. */
export function keyPress(typed: string): KeyPress | null {
  const key = PLAIN[typed] ?? typed
  if (NAMED[key]) return { key, code: key, keyCode: NAMED[key], shiftKey: false }
  if (/^[a-z]$/i.test(key)) return { key, code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), shiftKey: key !== key.toLowerCase() }
  const symbol = SYMBOLS.find(([, , plain, shifted]) => plain === key || shifted === key)
  return symbol ? { key, code: symbol[0], keyCode: symbol[1], shiftKey: symbol[2] !== key } : null
}

/** Script that types one key into the computer's screen, which listens for a real keyboard. */
export function typeKeyScript(typed: string): string | null {
  const press = keyPress(typed)
  if (!press) return null
  const init = JSON.stringify({ ...press, which: press.keyCode, bubbles: true, cancelable: true, composed: true })
  return `(function(){var t=document.activeElement||document.body,o=${init};
var s=o.shiftKey?{key:'Shift',code:'ShiftLeft',keyCode:16,which:16,bubbles:true,cancelable:true,composed:true}:null;
if(s)t.dispatchEvent(new KeyboardEvent('keydown',Object.assign({shiftKey:true},s)));
t.dispatchEvent(new KeyboardEvent('keydown',o));t.dispatchEvent(new KeyboardEvent('keyup',o));
if(s)t.dispatchEvent(new KeyboardEvent('keyup',s))})();true;`
}
