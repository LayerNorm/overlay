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

/** Names of keys a phone keyboard sends that aren't letters. */
const NAMED: Record<string, string> = { Backspace: 'Backspace', Enter: 'Enter', Tab: 'Tab', '\n': 'Enter' }

/** Script that types one key into the computer's screen, which listens for a real keyboard. */
export function typeKeyScript(key: string): string {
  const name = NAMED[key] ?? key
  const code = name.length > 1 ? name : /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : name === ' ' ? 'Space' : ''
  const keyCode = name === 'Backspace' ? 8 : name === 'Enter' ? 13 : name === 'Tab' ? 9 : name.toUpperCase().charCodeAt(0)
  const init = JSON.stringify({ key: name, code, keyCode, which: keyCode, shiftKey: /^[A-Z]$/.test(name), bubbles: true, cancelable: true, composed: true })
  return `(function(){var t=document.activeElement||document.body,o=${init.replace(/[\u2028\u2029]/g, '')};['keydown','keypress','keyup'].forEach(function(n){if(n==='keypress'&&o.key.length>1&&o.key!=='Enter')return;t.dispatchEvent(new KeyboardEvent(n,o))})})();true;`
}
