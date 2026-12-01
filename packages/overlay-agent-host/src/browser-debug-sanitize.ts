/**
 * Hides credentials in what the browser debugging actions return. The cloud driver has the same rules in Python
 * (overlay-sandbox-runtime `browser-debug-sanitize.ts`). Both are tested with `fixtures/browser-debug-cases.json`, so
 * change them together. The patterns avoid `\w`, `\s` and `\b`, which differ between the two languages.
 */
import { startOfText } from '@layernorm/overlay-agent-bridge-protocol'

export const HIDDEN = '[hidden]'
/** Callers that cut text first keep one character more, so a value cut in the middle is still noticed and dropped. */
export const MAX_INPUT = 4_000
const MAX_URL = 500
const MAX_TEXT = 1_000

const KEY = '(?:sk|pk|rk)[-_][A-Za-z0-9_-]{12,}|whsec_[A-Za-z0-9+/=]{12,}|xox[a-z]-[A-Za-z0-9-]{10,}|gh[opsur]_[A-Za-z0-9]{16,}'
  + '|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{20,}|ya29[.][A-Za-z0-9._-]{10,}'
  + '|npm_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|ovmcu_[a-z]_[A-Za-z0-9._-]{8,}|ovlp_[A-Za-z0-9]{8,}'
  + '|eyJ[A-Za-z0-9_-]{8,}(?:[.][A-Za-z0-9_-]*){1,4}'
const KEY_PATTERN = new RegExp(`(?<![A-Za-z0-9])(?:${KEY})`, 'g')
const HAS_KEY = new RegExp(`(?<![A-Za-z0-9])(?:${KEY})`)
const SECRET_WORD = '(?:password|passwd|passphrase|passcode|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?id|signature|otp|auth[_-]?code|jwt)'
const SECRET_NAME = `[A-Za-z0-9_.-]{0,40}${SECRET_WORD}[A-Za-z0-9_.-]{0,40}`
const SEPARATOR = '(?:\\\\?["\'])?[ \\t]*[:=][ \\t]*'
/** Headers can hold several values, so the rest of the line is hidden. */
const HEADER_PATTERN = new RegExp(`((?:cookie|authorization)${SEPARATOR})[^\\r\\n]+`, 'gi')
/** The credential after `Bearer` or `Basic` is the secret, so both go. Inside a JSON string, quotes are escaped. */
const SCHEME = '(?:(?:bearer|basic|token|apikey)[ \\t]+)?'
const ESCAPED_QUOTED = /\\"(?:[^"\\]|\\\\\\"|\\\\|\\[^"\\])*(?:\\")?/.source
const PAIR_PATTERN = new RegExp(`(${SECRET_NAME}${SEPARATOR})${SCHEME}(?:${ESCAPED_QUOTED}|"(?:[^"\\\\]|\\\\.)*"?|'(?:[^'\\\\]|\\\\.)*'?|[^ \\t\\r\\n&;]+)`, 'gi')
const ENDS_WITH_SECRET_NAME = new RegExp(`${SECRET_WORD}[A-Za-z0-9_.-]{0,40}["']?[ \\t]*[:=]?[ \\t]*$`, 'i')
const BEARER_PATTERN = /(bearer[ \t]+)[^ \t\r\n"',;]{6,}/gi
const URL_PATTERN = /(?:[A-Za-z][A-Za-z0-9+.-]{0,20}:)?[/][/][^ \t\r\n"<>\x60]+|[/][^ \t\r\n"<>\x60?]{0,500}[?][^ \t\r\n"<>\x60]+|(?:data|blob):[^ \t\r\n"<>\x60]+/g
const STATIC_FILE = /[.](?:js|mjs|cjs|ts|tsx|jsx|css|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|wasm|html)(?::[0-9]+){0,2}[)'.,;:]*$/i
const TOKEN_PARENT = /^(?:tokens?|reset|reset-password|password-reset|verify|verification|invites?|invitations?|magic|magic-link|confirm|activate|unsubscribe|otp|code|key|secret|share|s)$/i

function looksLikeToken(value: string, parent = ''): boolean {
  if (HAS_KEY.test(value)) return true
  // An encoded address or query inside a path can hold its own credentials.
  if (/%(?:25)*(?:3[dDfF]|26|40)/.test(value)) return true
  if (TOKEN_PARENT.test(parent) && value.length >= 6 && /[0-9A-Z]/.test(value)) return true
  if (STATIC_FILE.test(value)) return false
  if (value.length < 20) return false
  if (/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.test(value)) return true
  if (/[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value)) return true
  return /[A-Za-z0-9]{32,}/.test(value)
    || (value.match(/[A-Za-z0-9]{16,}/g) ?? []).some(run => /[0-9]/.test(run))
}

function hideValue(part: string): string {
  const equals = part.indexOf('=')
  const name = equals < 0 ? part : part.slice(0, equals)
  const shown = looksLikeToken(name) || name.length > 60 ? HIDDEN : name
  return equals < 0 ? shown : `${shown}=${HIDDEN}`
}

/** Keeps the address and the names in its query. Hides sign-in details, every query value and token-like path parts. */
export function sanitizeDebugUrl(input: string): string {
  const value = input.slice(0, MAX_INPUT)
  const inline = /^(data|blob|javascript):/i.exec(value)
  if (inline) return `${inline[1]!.toLowerCase()}:${HIDDEN}`
  const address = value.split('#')[0]!
  const question = address.indexOf('?')
  const query = question < 0 ? null : address.slice(question + 1)
  let path = question < 0 ? address : address.slice(0, question)
  let origin = ''
  const authority = /^((?:[A-Za-z][A-Za-z0-9+.-]*:)?[/][/])([^/\\]*)/.exec(path)
  if (authority) {
    origin = authority[1]! + authority[2]!.slice(authority[2]!.lastIndexOf('@') + 1)
    path = path.slice(authority[0].length)
  }
  let parent = ''
  const segments = path.split('/').map((segment) => {
    const [name = '', ...parameters] = segment.split(';')
    const shown = looksLikeToken(name, parent) ? HIDDEN : name
    parent = name
    return [shown, ...parameters.map(hideValue)].join(';')
  })
  const names = query === null ? '' : `?${query.split('&').slice(0, 50).map(hideValue).join('&')}`
  return startOfText(origin + segments.join('/') + names, MAX_URL)
}

/** Hides addresses' secrets, bearer tokens, JWTs, common key formats and values named like a secret. */
export function sanitizeDebugText(input: string): string {
  // Drop a value that was cut in the middle: half a key no longer looks like one.
  const value = input.length <= MAX_INPUT ? input : input.slice(0, MAX_INPUT).replace(/[^ \t\r\n]+$/, '')
  return startOfText(value
    .replace(URL_PATTERN, url => sanitizeDebugUrl(url))
    .replace(HEADER_PATTERN, `$1${HIDDEN}`)
    .replace(PAIR_PATTERN, `$1${HIDDEN}`)
    .replace(BEARER_PATTERN, `$1${HIDDEN}`)
    .replace(KEY_PATTERN, HIDDEN), MAX_TEXT)
}

/** Joins console arguments. `console.log('token', value)` names its secret in the argument before it. */
export function joinDebugArguments(values: string[]): string {
  return values.map((value, index) => index > 0 && ENDS_WITH_SECRET_NAME.test(values[index - 1]!.slice(-200)) ? HIDDEN : value).join(' ')
}
