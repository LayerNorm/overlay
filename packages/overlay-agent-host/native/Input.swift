import AppKit
import Carbon.HIToolbox

/// Shared between the work queue and the main thread: whether the person took over, or pressed Stop.
final class Control {
  static let shared = Control()
  private let lock = NSLock()
  private var person = false
  private var stopped = false

  var personActive: Bool { get { lock.withLock { person } } set { lock.withLock { person = newValue } } }
  var isStopped: Bool { get { lock.withLock { stopped } } set { lock.withLock { stopped = newValue } } }

  func check() throws {
    if isStopped { throw Failure(code: "stopped_by_person", message: "The person pressed Stop. Don't use their computer any more in this task, and say where it stands.") }
    if personActive { throw Failure(code: "person_active", message: "The person is using their mouse or keyboard.") }
  }
}

enum Keys {
  struct Stroke { let code: CGKeyCode; let flags: CGEventFlags; var text: String? = nil }

  private static let special: [String: Int] = [
    "return": 36, "enter": 36, "tab": 48, "space": 49, "backspace": 51, "delete": 51, "forwarddelete": 117, "del": 117, "escape": 53, "esc": 53,
    "left": 123, "right": 124, "down": 125, "up": 126, "arrowleft": 123, "arrowright": 124, "arrowdown": 125, "arrowup": 126,
    "home": 115, "end": 119, "pageup": 116, "pagedown": 121, "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98,
    "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111, "plus": 24, "minus": 27,
  ]
  private static let modifiers: [String: (CGEventFlags, Int)] = [
    "cmd": (.maskCommand, 55), "command": (.maskCommand, 55), "meta": (.maskCommand, 55), "super": (.maskCommand, 55),
    "shift": (.maskShift, 56), "ctrl": (.maskControl, 59), "control": (.maskControl, 59),
    "alt": (.maskAlternate, 58), "option": (.maskAlternate, 58), "opt": (.maskAlternate, 58), "fn": (.maskSecondaryFn, 63),
  ]

  /// Which key makes each character on the person's own keyboard layout.
  private static var layout: [Character: Stroke] = [:]
  static func readLayout() {
    var found: [Character: Stroke] = [:]
    guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
          let pointer = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return }
    let data = Unmanaged<CFData>.fromOpaque(pointer).takeUnretainedValue() as Data
    data.withUnsafeBytes { bytes in
      guard let table = bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return }
      for (shift, flags) in [(UInt32(0), CGEventFlags()), (UInt32(2), .maskShift)] {
        for code in 0..<51 {
          var dead: UInt32 = 0, length = 0
          var characters = [UniChar](repeating: 0, count: 4)
          guard UCKeyTranslate(table, UInt16(code), UInt16(kUCKeyActionDown), shift, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask),
                               &dead, 4, &length, &characters) == noErr, length == 1 else { continue }
          let character = Character(String(utf16CodeUnits: characters, count: 1))
          if found[character] == nil { found[character] = Stroke(code: CGKeyCode(code), flags: flags, text: String(character)) }
        }
      }
    }
    found["\n"] = Stroke(code: 36, flags: []); found["\t"] = Stroke(code: 48, flags: []); found[" "] = Stroke(code: 49, flags: [], text: " ")
    layout = found
  }

  /// The key for a character plus the character itself: apps read one or the other.
  static func stroke(_ character: Character) -> Stroke { layout[character] ?? Stroke(code: 255, flags: [], text: String(character)) }

  static func chords(_ text: String) throws -> [Stroke] {
    try text.split(separator: " ").map { part in
      var flags: CGEventFlags = [], code: CGKeyCode?
      let names = part == "+" ? ["plus"] : part.lowercased().replacingOccurrences(of: "++", with: "+plus").split(separator: "+").map(String.init)
      for name in names {
        if let modifier = modifiers[name] { flags.insert(modifier.0) }
        else if let key = special[name.replacingOccurrences(of: "_", with: "")] { code = CGKeyCode(key) }
        else if name.count == 1, let key = layout[Character(name)] { code = key.code; flags.formUnion(key.flags) }
        else { throw Failure(code: "invalid_input", message: "There is no key called \"\(name)\". Use names such as return, escape, left, cmd+s or shift+tab.") }
      }
      if let code { return Stroke(code: code, flags: flags) }
      guard let only = names.last.flatMap({ modifiers[$0] }) else { throw Failure(code: "invalid_input", message: "keys must name a key, such as cmd+c.") }
      return Stroke(code: CGKeyCode(only.1), flags: only.0)
    }
  }

  static func held(_ flags: CGEventFlags) -> [(CGEventFlags, CGKeyCode)] {
    [(.maskShift, 56), (.maskControl, 59), (.maskAlternate, 58), (.maskCommand, 55)].filter { flags.contains($0.0) }
  }
}

/// Sends input either to one window's app alone, or as the person's own mouse and keyboard.
struct Input {
  /// Marks events Overlay makes, so they aren't mistaken for the person's.
  static let tag: Int64 = 0x4F564C59

  let window: Window?
  /// The real pointer and keyboard. Otherwise the pointer, the app in front and the window order stay as they are.
  let real: Bool
  private let source = CGEventSource(stateID: .privateState)
  private let group = Int64(Date().timeIntervalSince1970 * 1000) % 1_000_000_000

  init(window: Window?, real: Bool) {
    self.window = window
    self.real = real
    source?.localEventsSuppressionInterval = 0
  }

  private func post(_ event: CGEvent?, _ flags: CGEventFlags = []) {
    guard let event else { return }
    event.flags = flags
    event.timestamp = CGEventTimestamp(ProcessInfo.processInfo.systemUptime * 1e9)
    event.setIntegerValueField(.eventSourceUserData, value: Input.tag)
    if real { event.post(tap: .cghidEventTap) } else if let window { event.postToPid(window.pid) }
  }

  private func aim(_ event: CGEvent, _ point: CGPoint, _ fields: [(UInt32, Int64)]) {
    guard !real, let window else { return }
    Private.setWindowLocation?(event, CGPoint(x: point.x - window.frame.minX, y: point.y - window.frame.minY))
    let number = Int64(window.id)
    for (field, value) in fields + [(40, Int64(window.pid)), (51, number), (91, number), (92, number)] { Private.setField?(event, field, value) }
  }

  private func mouse(_ type: CGEventType, _ point: CGPoint, _ button: CGMouseButton = .left, clicks: Int64 = 0, flags: CGEventFlags = []) {
    guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: button) else { return }
    event.setIntegerValueField(.mouseEventClickState, value: clicks)
    aim(event, point, [(0, type == .mouseMoved ? 2 : 3), (1, clicks), (3, Int64(button.rawValue)), (7, 3), (58, group)])
    post(event, flags)
  }

  /// Moves the pointer a person sees: Overlay's own one in the background, the real one otherwise.
  func travel(to point: CGPoint, flags: CGEventFlags = []) throws {
    if real {
      let start = CGEvent(source: nil)?.location ?? point
      let distance = hypot(point.x - start.x, point.y - start.y)
      let steps = distance < 2 || Overlay.still ? 1 : Int(min(0.24, 0.07 + distance / 7000) * 120)
      for step in 1...max(1, steps) {
        try Control.shared.check()
        let t = Double(step) / Double(max(1, steps)), eased = 1 - pow(1 - t, 3)
        let here = CGPoint(x: start.x + (point.x - start.x) * eased, y: start.y + (point.y - start.y) * eased)
        mouse(.mouseMoved, here, flags: flags)
        Overlay.shared.follow(here)
        if steps > 1 { pause(1.0 / 120) }
      }
    } else {
      pause(Overlay.shared.glide(to: point, in: window))
      try Control.shared.check()
      mouse(.mouseMoved, point, flags: flags)
    }
  }

  func click(_ point: CGPoint, button: String, count: Int, flags: CGEventFlags) throws {
    let kinds: (CGEventType, CGEventType, CGMouseButton) = button == "right" ? (.rightMouseDown, .rightMouseUp, .right)
      : button == "middle" ? (.otherMouseDown, .otherMouseUp, .center) : (.leftMouseDown, .leftMouseUp, .left)
    try travel(to: point, flags: flags)
    pause(0.03)
    Overlay.shared.press()
    for index in 1...max(1, count) {
      try Control.shared.check()
      mouse(kinds.0, point, kinds.2, clicks: Int64(index), flags: flags)
      pause(0.03)
      mouse(kinds.1, point, kinds.2, clicks: Int64(index), flags: flags)
      if index < count { pause(0.05) }
    }
  }

  /// Follows a path smoothly with the button down. Three or more points make a curve.
  func drag(_ path: [CGPoint], flags: CGEventFlags) throws {
    try travel(to: path[0], flags: flags)
    pause(0.03)
    mouse(.leftMouseDown, path[0], clicks: 1, flags: flags)
    var last = path[0]
    defer { mouse(.leftMouseUp, last, clicks: 1, flags: flags) }
    pause(0.08)
    for index in 1..<path.count {
      let a = path[max(0, index - 2)], b = path[index - 1], c = path[index], d = path[min(path.count - 1, index + 1)]
      let steps = max(6, min(60, Int(hypot(c.x - b.x, c.y - b.y) / 8)))
      for step in 1...steps {
        try Control.shared.check()
        let t = Double(step) / Double(steps)
        func curve(_ a: Double, _ b: Double, _ c: Double, _ d: Double) -> Double {
          path.count < 3 ? b + (c - b) * t : 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t)
        }
        last = CGPoint(x: curve(a.x, b.x, c.x, d.x), y: curve(a.y, b.y, c.y, d.y))
        mouse(.leftMouseDragged, last, clicks: 1, flags: flags)
        Overlay.shared.follow(last)
        pause(1.0 / 120)
      }
    }
    pause(0.08)
  }

  /// Like two fingers on a trackpad: the gesture starts, moves, ends and coasts.
  func scroll(_ point: CGPoint, direction: String, amount: Int, flags: CGEventFlags) throws {
    let unit: (Int32, Int32) = ["up": (0, 10), "down": (0, -10), "left": (10, 0)][direction] ?? (-10, 0)
    try travel(to: point)
    func wheel(_ share: Double, _ phase: Int64, _ coasting: Int64) {
      guard let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: Int32(Double(unit.1) * share),
                                wheel2: Int32(Double(unit.0) * share), wheel3: 0) else { return }
      event.location = point
      aim(event, point, [])
      event.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
      event.setIntegerValueField(.scrollWheelEventScrollPhase, value: phase)
      event.setIntegerValueField(.scrollWheelEventMomentumPhase, value: coasting)
      post(event, flags)
      pause(0.006)
    }
    for step in 0..<(amount * 6) { try Control.shared.check(); wheel(1, step == 0 ? 1 : 2, 0) }
    wheel(0, 4, 0)
    for (share, coasting) in [(0.4, Int64(1)), (0.2, 2), (0.1, 2), (0, 3)] { wheel(share, 0, coasting) }
  }

  private func press(_ stroke: Keys.Stroke, hold: Double) {
    let held = Keys.held(stroke.flags)
    var now: CGEventFlags = []
    // Real modifier keys go down first: a mirrored or remote screen reads the keys, not the flags.
    for (flag, code) in held { now.insert(flag); post(CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true), now) }
    for down in [true, false] {
      let event = CGEvent(keyboardEventSource: source, virtualKey: stroke.code, keyDown: down)
      if let text = stroke.text { let units = Array(text.utf16); event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units) }
      post(event, stroke.flags)
      if down { pause(hold) }
    }
    for (flag, code) in held.reversed() { now.remove(flag); post(CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false), now) }
  }

  func type(_ text: String) throws {
    for character in text.replacingOccurrences(of: "\r\n", with: "\n") {
      try Control.shared.check()
      press(Keys.stroke(character), hold: 0.002)
      pause(0.003)
    }
  }

  func key(_ chords: [Keys.Stroke], hold: Double) throws {
    for (index, chord) in chords.enumerated() {
      if index > 0 { pause(0.03) }
      try Control.shared.check()
      // Held in short steps, so Stop and the person can end it early.
      if hold > 0.05 {
        let down = { (on: Bool) in post(CGEvent(keyboardEventSource: source, virtualKey: chord.code, keyDown: on), chord.flags) }
        down(true)
        defer { down(false) }
        let until = Date().addingTimeInterval(hold)
        while Date() < until { try Control.shared.check(); pause(0.02) }
      } else { press(chord, hold: 0.012) }
    }
  }

  func holding(_ chords: [Keys.Stroke], _ work: (CGEventFlags) throws -> Void) rethrows {
    var flags: CGEventFlags = []
    for chord in chords { flags.formUnion(chord.flags) }
    for chord in chords { post(CGEvent(keyboardEventSource: source, virtualKey: chord.code, keyDown: true), flags) }
    defer { for chord in chords.reversed() { post(CGEvent(keyboardEventSource: source, virtualKey: chord.code, keyDown: false)) } }
    try work(flags)
  }
}

/// Some apps ignore input unless they believe they are in front. This tells one app so while Overlay uses it: macOS keeps
/// the app in front, the keyboard and the window order as they are. It lasts across actions, so only the first one waits.
enum Belief {
  private static var current: Window?
  private static var generation = 0

  static func hold(_ window: Window) {
    generation += 1
    if current?.id == window.id { return }
    release()
    tell(window, true)
    current = window
    // iPhone Mirroring needs this long to take its first input. Other apps are ready at once.
    let mirrored = NSRunningApplication(processIdentifier: window.pid)?.bundleIdentifier == "com.apple.ScreenContinuity"
    pause(mirrored ? 0.5 : 0.06)
  }

  static func release() {
    if let window = current { tell(window, false) }
    current = nil
  }

  /// Ends it after a pause in the work, unless something used it again.
  static func releaseSoon(_ queue: DispatchQueue) {
    let now = generation
    queue.asyncAfter(deadline: .now() + 4) { if generation == now { release() } }
  }

  private static func tell(_ window: Window, _ on: Bool) {
    guard let find = Private.processForPID, let front = Private.frontProcess, let post = Private.postRecord else { return }
    var process = [UInt8](repeating: 0, count: 8), first = process
    guard find(window.pid, &process) == 0 else { return }
    if front(&first) == 0 && first == process { return }
    func send(_ fields: [(Int, UInt8)], outside: Bool = false) {
      var record = [UInt8](repeating: 0, count: 0xf8)
      record[0x04] = 0xf8
      for (at, value) in fields { record[at] = value }
      if outside { for at in 0x20..<0x30 { record[at] = 0xff } }
      for byte in 0..<4 { record[0x3c + byte] = UInt8((window.id >> (8 * UInt32(byte))) & 0xff) }
      _ = post(&process, &record)
    }
    send([(0x08, 0x0d), (0x8a, on ? 1 : 2)])
    // Makes the window the app's key one: a press and release outside its content.
    if on { send([(0x08, 1), (0x3a, 0x10)], outside: true); send([(0x08, 2), (0x3a, 0x10)], outside: true) }
  }
}
