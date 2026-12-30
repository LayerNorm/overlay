import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { LocalToolFailure } from './local-tools-errors.js'

const run = promisify(execFile)
/** Same coordinate space as the cloud driver: screenshots are at most this wide and input uses their pixels. */
export const SCREENSHOT_MAX_WIDTH = 1280
const SCREENSHOT_MAX_BYTES = 520 * 1024

/**
 * macOS desktop control through tools that ship with the OS: `screencapture`,
 * `sips` and JavaScript for Automation (CoreGraphics events). Nothing is
 * installed. The process that started the host (Overlay Desktop) must have the
 * Screen Recording and Accessibility permissions.
 */
const JXA = String.raw`
ObjC.import('CoreGraphics'); ObjC.import('ApplicationServices'); ObjC.import('AppKit')
ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []])
ObjC.bindFunction('CGRequestScreenCaptureAccess', ['bool', []])
const KEYS = {return:36, enter:36, kp_enter:76, tab:48, space:49, backspace:51, delete:117, forwarddelete:117, escape:53, esc:53,
  left:123, right:124, down:125, up:126, home:115, end:119, pageup:116, prior:116, pagedown:121, next:121, page_up:116, page_down:121,
  f1:122, f2:120, f3:99, f4:118, f5:96, f6:97, f7:98, f8:100, f9:101, f10:109, f11:103, f12:111,
  a:0, b:11, c:8, d:2, e:14, f:3, g:5, h:4, i:34, j:38, k:40, l:37, m:46, n:45, o:31, p:35, q:12, r:15, s:1, t:17, u:32, v:9, w:13, x:7, y:16, z:6,
  '0':29, '1':18, '2':19, '3':20, '4':21, '5':23, '6':22, '7':26, '8':28, '9':25,
  minus:27, '-':27, equal:24, '=':24, bracketleft:33, '[':33, bracketright:30, ']':30, backslash:42, '\\':42, semicolon:41, ';':41,
  apostrophe:39, "'":39, comma:43, ',':43, period:47, '.':47, slash:44, '/':44, grave:50, '\x60':50}
const MODS = {cmd:0x100000, command:0x100000, super:0x100000, meta:0x100000, win:0x100000, shift:0x20000, ctrl:0x40000, control:0x40000, alt:0x80000, option:0x80000, opt:0x80000}
function fail(code, message, missing) { return JSON.stringify({error: {code, message, missing: missing || []}}) }
function geometry() {
  const bounds = $.CGDisplayBounds($.CGMainDisplayID())
  const scale = $.NSScreen.mainScreen.backingScaleFactor
  const pointsWidth = bounds.size.width, pointsHeight = bounds.size.height
  const pixelWidth = Math.round(pointsWidth * scale)
  const width = Math.min(pixelWidth, ${SCREENSHOT_MAX_WIDTH})
  const height = Math.max(1, Math.round(pointsHeight * scale * width / pixelWidth))
  return {pointsWidth, pointsHeight, width, height}
}
function toPoint(g, x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= g.width || y >= g.height) throw {code:'invalid_input', message:'The point is outside the screenshot.'}
  return $.CGPointMake(x * g.pointsWidth / g.width, y * g.pointsHeight / g.height)
}
function mouse(type, point, button, clicks) {
  const event = $.CGEventCreateMouseEvent(null, type, point, button)
  if (clicks) $.CGEventSetIntegerValueField(event, $.kCGMouseEventClickState, clicks)
  $.CGEventPost($.kCGHIDEventTap, event)
}
function current() { return $.CGEventGetLocation($.CGEventCreate(null)) }
const BUTTONS = {left: [1, 2, 0, 6], right: [3, 4, 1, 7], middle: [25, 26, 2, 27]}
function key(code, flags) {
  const down = $.CGEventCreateKeyboardEvent(null, code, true), up = $.CGEventCreateKeyboardEvent(null, code, false)
  $.CGEventSetFlags(down, flags); $.CGEventSetFlags(up, flags)
  $.CGEventPost($.kCGHIDEventTap, down); delay(0.01); $.CGEventPost($.kCGHIDEventTap, up)
}
function parseChord(text) {
  let flags = 0, code = null
  for (const part of text.split('+').map(value => value.trim().toLowerCase()).filter(Boolean)) {
    if (MODS[part] !== undefined) flags |= MODS[part]
    else if (KEYS[part] !== undefined) code = KEYS[part]
    else throw {code:'invalid_input', message:'Unknown key: ' + part}
  }
  if (code === null) throw {code:'invalid_input', message:'keys must name a key, for example cmd+c or Return.'}
  return {code, flags}
}
function chords(keys) { return keys.trim().split(/\s+/).map(parseChord) }
function chord(text) { const {code, flags} = parseChord(text); key(code, flags) }
function typeText(text) {
  // Pasting types any Unicode text exactly; the user's plain-text clipboard is restored afterwards.
  const board = $.NSPasteboard.generalPasteboard
  const previous = board.stringForType($.NSPasteboardTypeString)
  board.clearContents
  board.setStringForType($(text), $.NSPasteboardTypeString)
  const written = board.changeCount
  key(9, 0x100000)
  delay(0.35)
  if (board.changeCount === written) {
    board.clearContents
    if (previous && !previous.isNil()) board.setStringForType(previous, $.NSPasteboardTypeString)
  }
}
// Mouse and keyboard input for one window, sent to its app alone. The pointer, the front app and the window order stay
// as they are, and windows on top don't matter. The two private functions name the window, which no public one does.
function windowInput(request) {
  ObjC.bindFunction('SLEventSetIntegerValueField', ['void', ['void *', 'unsigned int', 'long long']])
  ObjC.bindFunction('CGEventSetWindowLocation', ['void', ['void *', 'double', 'double']])
  ObjC.bindFunction('CGEventKeyboardSetUnicodeString', ['void', ['void *', 'unsigned long', 'void *']])
  const keys = request.kind === 'press' ? chords(request.keys) : []
  if (keys.some(chord => chord.code === KEYS.q && chord.flags & MODS.cmd)) throw {code:'policy_denied', message:'Overlay does not quit apps with a shortcut. Ask the person to do it.'}
  const group = Date.now() % 1000000000
  // Modifier keys the person holds down must not change what the agent does, so every event sets its own.
  // Events are made at time zero, which leaves a scroll without any speed, so each gets the real time.
  const post = (event, flags) => {
    $.CGEventSetFlags(event, flags || 0)
    $.CGEventSetTimestamp(event, Math.round($.NSProcessInfo.processInfo.systemUptime * 1e9))
    $.CGEventPostToPid(request.pid, event)
  }
  const place = (event, x, y, fields) => {
    $.CGEventSetLocation(event, $.CGPointMake(request.left + x, request.top + y))
    $.CGEventSetWindowLocation(event, x, y)
    for (const [field, value] of [...fields, [40, request.pid], [51, request.windowNumber], [91, request.windowNumber], [92, request.windowNumber]]) $.SLEventSetIntegerValueField(event, field, value)
  }
  const send = (type, phase, clicks, x, y) => {
    const event = $.CGEventCreateMouseEvent(null, type, $.CGPointMake(request.left + x, request.top + y), 0)
    place(event, x, y, [[0, phase], [1, clicks], [3, 0], [7, 3], [58, group]])
    post(event)
  }
  const wheel = (dx, dy, phase, coasting) => {
    const event = $.CGEventCreateScrollWheelEvent2(null, 0, 2, dy, dx, 0)
    place(event, request.x, request.y, [[88, 1], [99, phase], [123, coasting || 0]])
    post(event)
  }
  const press = (code, flags, text) => {
    // Real modifier keys go down first: a mirrored or remote screen reads the keys, not the flags.
    const held = [[MODS.shift, 56], [MODS.ctrl, 59], [MODS.alt, 58], [MODS.cmd, 55]].filter(([mask]) => flags & mask)
    let now = 0
    for (const [mask, modifier] of held) { now |= mask; post($.CGEventCreateKeyboardEvent(null, modifier, true), now) }
    for (const down of [true, false]) {
      const event = $.CGEventCreateKeyboardEvent(null, code, down)
      if (text) $.CGEventKeyboardSetUnicodeString(event, text.length, $(text).dataUsingEncoding($.NSUTF16LittleEndianStringEncoding).bytes)
      post(event, flags); delay(0.004)
    }
    for (const [mask, modifier] of held.reverse()) { now &= ~mask; post($.CGEventCreateKeyboardEvent(null, modifier, false), now) }
  }
  // Some apps (iPhone Mirroring is one) ignore input unless they believe they are active and this is their key window.
  // This tells only this app so, while the input is sent: macOS keeps the front app, the keyboard and the window order
  // as they are. Shorter waits, without the key window, did nothing in iPhone Mirroring.
  const believe = belief(request.pid, request.windowNumber)
  believe(true); delay(0.5)
  try {
    const {x, y} = request
    if (request.kind === 'click') {
      send(5, 2, 0, x, y); delay(0.1); send(1, 3, 1, x, y); delay(0.12); send(2, 3, 1, x, y)
    } else if (request.kind === 'drag') {
      send(5, 2, 0, x, y); delay(0.1); send(1, 3, 1, x, y); delay(0.08)
      for (let step = 1; step <= 24; step++) { send(6, 3, 1, x + (request.toX - x) * step / 24, y + (request.toY - y) * step / 24); delay(0.016) }
      delay(0.08); send(2, 3, 1, request.toX, request.toY)
    } else if (request.kind === 'scroll') {
      const [dx, dy] = {up: [0, 10], down: [0, -10], left: [10, 0], right: [-10, 0]}[request.direction]
      const steps = request.amount * 6
      send(5, 2, 0, x, y); delay(0.05)
      for (let step = 0; step < steps; step++) { wheel(dx, dy, step ? 2 : 1); delay(0.012) }
      // Like fingers leaving a trackpad: the gesture ends, then coasts to a stop. iPhone Mirroring can still leave the
      // phone between two pages; the next scroll frees it.
      wheel(0, 0, 4); delay(0.012)
      for (const [part, coasting] of [[0.4, 1], [0.2, 2], [0.1, 2], [0, 3]]) { wheel(Math.round(dx * part), Math.round(dy * part), 0, coasting); delay(0.012) }
    } else if (request.kind === 'type') {
      for (const character of request.text.replace(/\r\n?/g, '\n')) { const key = keyFor(character); press(key.code, key.flags, key.text); delay(0.004) }
    } else {
      for (const chord of keys) { press(chord.code, chord.flags); delay(0.03) }
    }
    delay(0.6)
  } finally { believe(false) }
}
const SHIFTED = {'~':'\x60', '!':'1', '@':'2', '#':'3', '$':'4', '%':'5', '^':'6', '&':'7', '*':'8', '(':'9', ')':'0', _:'-', '+':'=', '{':'[', '}':']', '|':'\\', ':':';', '"':"'", '<':',', '>':'.', '?':'/'}
// The US key for a character plus the character itself: apps read one or the other. Without a US key only the character goes.
function keyFor(character) {
  if (character === '\n') return {code: KEYS.return, flags: 0}
  if (character === '\t') return {code: KEYS.tab, flags: 0}
  if (character === ' ') return {code: KEYS.space, flags: 0, text: character}
  if (/^[A-Z]$/.test(character)) return {code: KEYS[character.toLowerCase()], flags: MODS.shift, text: character}
  if (Object.hasOwn(SHIFTED, character)) return {code: KEYS[SHIFTED[character]], flags: MODS.shift, text: character}
  if (character.length === 1 && Object.hasOwn(KEYS, character)) return {code: KEYS[character], flags: 0, text: character}
  return {code: 255, flags: 0, text: character}
}
// Pictures a window that isn't on the desktop in front, which screencapture refuses. Window switchers use the same call.
function windowImage(request) {
  ObjC.bindFunction('CGSMainConnectionID', ['int', []])
  ObjC.bindFunction('CGSHWCaptureWindowList', ['id', ['int', 'unsigned int *', 'int', 'unsigned int']])
  const numbers = Ref('unsigned int')
  numbers[0] = request.windowNumber
  // The window without its shadow or anything over it, in full resolution.
  const images = $.CGSHWCaptureWindowList($.CGSMainConnectionID(), numbers, 1, (1 << 11) | (1 << 8) | (1 << 19))
  if (images.isNil() || !images.count) throw {code:'desktop_driver_failed', message:'The window could not be captured.'}
  const picture = $.NSBitmapImageRep.alloc.initWithCGImage(images.objectAtIndex(0))
  const jpeg = picture.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $())
  if (!jpeg.writeToFileAtomically($(request.path), true)) throw {code:'desktop_driver_failed', message:'The picture could not be saved.'}
}
function belief(pid, windowNumber) {
  ObjC.bindFunction('GetProcessForPID', ['int', ['int', 'void *']])
  ObjC.bindFunction('SLPSPostEventRecordTo', ['int', ['void *', 'void *']])
  const process = $.NSMutableData.dataWithLength(8)
  if ($.GetProcessForPID(pid, process.mutableBytes) !== 0) return () => {}
  const post = (fields) => {
    const record = new Array(0xf8).fill(0)
    record[0x04] = 0xf8
    for (const [at, value] of fields) record[at] = value
    for (let byte = 0; byte < 4; byte++) record[0x3c + byte] = (windowNumber >>> (8 * byte)) & 0xff
    const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    let text = ''
    for (let at = 0; at < 0xf8; at += 3) {
      const three = (record[at] << 16) | ((record[at + 1] || 0) << 8) | (record[at + 2] || 0)
      text += digits[three >> 18 & 63] + digits[three >> 12 & 63] + (at + 1 < 0xf8 ? digits[three >> 6 & 63] : '=') + (at + 2 < 0xf8 ? digits[three & 63] : '=')
    }
    const data = $.NSMutableData.alloc.initWithBase64EncodedStringOptions($(text), 0)
    $.SLPSPostEventRecordTo(process.mutableBytes, data.mutableBytes)
  }
  // Asked each time: the person can switch to or from the app while the input is sent.
  const inFront = () => {
    ObjC.bindFunction('GetFrontProcess', ['int', ['void *']])
    const front = $.NSMutableData.dataWithLength(8)
    return $.GetFrontProcess(front.mutableBytes) === 0 && front.isEqualToData(process)
  }
  return (on) => {
    if (inFront()) return
    post([[0x08, 0x0d], [0x8a, on ? 1 : 2]])
    if (!on) return
    // Makes the window the app's key one: a press and release outside its content.
    const outside = Array.from({ length: 16 }, (_, index) => [0x20 + index, 0xff])
    post([[0x08, 1], [0x3a, 0x10], ...outside]); post([[0x08, 2], [0x3a, 0x10], ...outside])
  }
}
function run() {
  try {
    const request = JSON.parse($.NSString.alloc.initWithDataEncoding($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile, $.NSUTF8StringEncoding).js)
    const command = request.command
    if (command === 'permissions') return JSON.stringify({accessibility: $.AXIsProcessTrusted(), screenRecording: $.CGPreflightScreenCaptureAccess()})
    if (command === 'request_permissions') {
      const options = $.NSDictionary.dictionaryWithObjectForKey($.kCFBooleanTrue, $.kAXTrustedCheckOptionPrompt)
      return JSON.stringify({accessibility: $.AXIsProcessTrustedWithOptions(options), screenRecording: $.CGRequestScreenCaptureAccess()})
    }
    if (command === 'window_image') { windowImage(request); return JSON.stringify({success: true}) }
    const g = geometry()
    if (command === 'geometry') return JSON.stringify(g)
    if (!$.AXIsProcessTrusted()) return fail('permission_required', 'Overlay needs the Accessibility permission on this computer to click and type. Ask the user to allow Overlay in System Settings → Privacy & Security → Accessibility.', ['accessibility'])
    if (command === 'window_input') {
      windowInput(request)
    } else if (command === 'click') {
      const point = toPoint(g, request.x, request.y)
      const button = BUTTONS[request.button || 'left']
      if (!button) throw {code:'invalid_input', message:'button must be left, middle, or right.'}
      const count = request.count === undefined ? 1 : request.count
      if (!Number.isInteger(count) || count < 1 || count > 25) throw {code:'invalid_input', message:'count must be between 1 and 25.'}
      mouse(5, point, button[2]); delay(0.03)
      for (let index = 1; index <= count; index++) { mouse(button[0], point, button[2], index); mouse(button[1], point, button[2], index); if (index < count) delay(0.08) }
    } else if (command === 'move') {
      mouse(5, toPoint(g, request.x, request.y), 0)
    } else if (command === 'drag') {
      if (!request.from || !request.to) throw {code:'invalid_input', message:'drag requires from and to points.'}
      const start = toPoint(g, request.from.x, request.from.y), end = toPoint(g, request.to.x, request.to.y)
      mouse(5, start, 0); mouse(1, start, 0, 1)
      for (let step = 1; step <= 10; step++) { mouse(6, $.CGPointMake(start.x + (end.x - start.x) * step / 10, start.y + (end.y - start.y) * step / 10), 0); delay(0.015) }
      mouse(2, end, 0, 1)
    } else if (command === 'type') {
      if (typeof request.text !== 'string' || request.text.length > 10000) throw {code:'invalid_input', message:'text must contain at most 10000 characters.'}
      typeText(request.text)
    } else if (command === 'key') {
      if (typeof request.keys !== 'string' || !request.keys.trim() || request.keys.length > 100) throw {code:'invalid_input', message:'keys must be a non-empty key sequence.'}
      for (const part of request.keys.trim().split(/\s+/)) { chord(part); delay(0.03) }
    } else if (command === 'scroll') {
      const deltas = {up: [3, 0], down: [-3, 0], left: [0, 3], right: [0, -3]}[request.direction]
      if (!deltas) throw {code:'invalid_input', message:'direction must be up, down, left, or right.'}
      if (!Number.isInteger(request.amount) || request.amount < 1 || request.amount > 25) throw {code:'invalid_input', message:'amount must be between 1 and 25.'}
      if (request.x !== undefined || request.y !== undefined) {
        const here = current()
        const x = request.x === undefined ? Math.round(here.x * g.width / g.pointsWidth) : request.x
        const y = request.y === undefined ? Math.round(here.y * g.height / g.pointsHeight) : request.y
        mouse(5, toPoint(g, x, y), 0)
      }
      for (let index = 0; index < request.amount; index++) { $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateScrollWheelEvent2(null, 1, 2, deltas[0], deltas[1], 0)); delay(0.04) }
    } else {
      throw {code:'invalid_input', message:'Unsupported desktop input command.'}
    }
    return JSON.stringify({success: true})
  } catch (error) {
    if (error && error.code) return fail(error.code, error.message)
    return fail('desktop_driver_failed', 'The desktop action failed: ' + String(error))
  }
}
`

async function jxa(request: Record<string, unknown>): Promise<Record<string, unknown>> {
  let stdout: string
  try {
    const running = run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA], { timeout: 30_000, maxBuffer: 1024 * 1024 })
    // On stdin, so typed text never shows in the process list.
    running.child.stdin?.on('error', () => undefined)
    running.child.stdin?.end(JSON.stringify(request))
    stdout = (await running).stdout
  } catch (error) {
    throw new LocalToolFailure('desktop_driver_failed', `The desktop action failed: ${(error as { stderr?: string }).stderr?.trim().slice(0, 300) || 'osascript did not complete'}`)
  }
  const value = JSON.parse(stdout.trim() || '{}') as Record<string, unknown>
  const error = value.error as { code?: string; message?: string; missing?: string[] } | undefined
  if (error) throw new LocalToolFailure(error.code ?? 'desktop_driver_failed', error.message ?? 'The desktop action failed.', error.missing ?? [])
  return value
}

export async function macDesktopPermissions(): Promise<{ accessibility: boolean; screenRecording: boolean }> {
  const value = await jxa({ command: 'permissions' })
  return { accessibility: value.accessibility === true, screenRecording: value.screenRecording === true }
}

/** Shows the macOS permission prompts; the user still has to switch them on in System Settings. */
export async function requestMacDesktopPermissions(): Promise<{ accessibility: boolean; screenRecording: boolean }> {
  const value = await jxa({ command: 'request_permissions' })
  return { accessibility: value.accessibility === true, screenRecording: value.screenRecording === true }
}

export async function macDesktopCapabilities(): Promise<Record<string, unknown>> {
  const [geometry, permissions] = await Promise.all([jxa({ command: 'geometry' }), macDesktopPermissions()])
  return {
    version: 'local-macos-1', display: 'main',
    screen: { width: geometry.width, height: geometry.height },
    input: permissions.accessibility, screenshot: permissions.screenRecording,
    missing: [...(permissions.accessibility ? [] : ['accessibility']), ...(permissions.screenRecording ? [] : ['screen_recording'])],
  }
}

export type MacImage = { width: number; height: number; imageBase64: string; mediaType: 'image/jpeg' }

function screenRecordingRequired(): LocalToolFailure {
  return new LocalToolFailure('permission_required',
    'Overlay needs the Screen Recording permission on this computer to take screenshots. Ask the user to allow Overlay in System Settings → Privacy & Security → Screen Recording.',
    ['screen_recording'])
}

export async function macScreenshot(): Promise<MacImage> {
  if (!(await macDesktopPermissions()).screenRecording) throw screenRecordingRequired()
  return await capture(['-m'], () => SCREENSHOT_MAX_WIDTH, 'The screenshot could not be captured.')
}

/** A picture of one window without its shadow, even when other windows cover it or it is on another desktop. */
export async function macWindowScreenshot(windowNumber: number): Promise<MacImage> {
  if (!(await macDesktopPermissions()).screenRecording) throw screenRecordingRequired()
  // Never enlarged, so a small window stays small.
  const fit = ({ width, height }: { width: number; height: number }) =>
    Math.max(1, Math.round(width * Math.min(1, SCREENSHOT_MAX_WIDTH / Math.max(width, height))))
  const failed = 'The window could not be captured. It may have closed.'
  return await capture(['-o', '-l', String(windowNumber)], fit, failed)
    // Refused for a window on another desktop.
    .catch(() => capture(async (path) => { await jxa({ command: 'window_image', windowNumber, path }) }, fit, failed))
}

async function capture(target: string[] | ((path: string) => Promise<void>), widthFor: (size: { width: number; height: number }) => number, failed: string): Promise<MacImage> {
  const directory = await mkdtemp(join(tmpdir(), 'overlay-shot-'))
  try {
    const raw = join(directory, 'raw.jpg')
    const shot = join(directory, 'shot.jpg')
    let size: { width: number; height: number }
    try {
      if (typeof target === 'function') await target(raw)
      else await run('/usr/sbin/screencapture', ['-x', ...target, '-t', 'jpg', raw], { timeout: 15_000 })
      size = jpegSize(await readFile(raw))
    } catch (_error) { throw new LocalToolFailure('desktop_driver_failed', failed) }
    // Keep the delivered image small enough to send: shrink quality before giving up.
    let bytes: Buffer | undefined
    for (const quality of [70, 50, 35]) {
      await run('/usr/bin/sips', ['--resampleWidth', String(widthFor(size)), '-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), raw, '--out', shot], { timeout: 15_000 })
      bytes = await readFile(shot)
      if (bytes.length <= SCREENSHOT_MAX_BYTES) break
    }
    if (!bytes || bytes.length > SCREENSHOT_MAX_BYTES) throw new LocalToolFailure('desktop_driver_failed', 'The screenshot was too large to send.')
    const { width, height } = jpegSize(bytes)
    return { width, height, imageBase64: bytes.toString('base64'), mediaType: 'image/jpeg' }
  } finally { await rm(directory, { recursive: true, force: true }) }
}

export async function macInput(command: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return await jxa({ ...args, command })
}

/** Input for one window. Points are from the window's top left corner, which is at `left`, `top` on the screen. */
export type MacWindowInput = { pid: number; windowNumber: number; left: number; top: number } & (
  | { kind: 'click'; x: number; y: number }
  | { kind: 'scroll'; x: number; y: number; direction: 'up' | 'down' | 'left' | 'right'; amount: number }
  | { kind: 'drag'; x: number; y: number; toX: number; toY: number }
  | { kind: 'type'; text: string }
  | { kind: 'press'; keys: string }
)

/** Sends input to a window in the background, even when other windows cover it. */
export async function macWindowInput(input: MacWindowInput): Promise<void> {
  await jxa({ ...input, command: 'window_input' })
}

/** Reads the frame size from a baseline or progressive JPEG header. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } {
  let offset = 2
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset++; continue }
    const marker = bytes[offset + 1]!
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[offset + 5]! << 8) | bytes[offset + 6]!, width: (bytes[offset + 7]! << 8) | bytes[offset + 8]! }
    }
    offset += 2 + length
  }
  throw new LocalToolFailure('desktop_driver_failed', 'The screenshot could not be read.')
}
