import AppKit

/// One action at a time, on the work queue: find what it is about, do it, and wait until the window has settled.
final class Work {
  private struct Picture { let width: Double; let height: Double; let size: CGSize }
  /// The size of the last picture of each window or display, which the agent's coordinates refer to.
  private var pictures: [String: Picture] = [:]
  let queue: DispatchQueue
  init(queue: DispatchQueue) { self.queue = queue }

  // MARK: Looking

  private func window(_ request: Fields) throws -> Window? {
    guard let id = request.int("window") else { return nil }
    guard let found = Windows.find(CGWindowID(id)) else { throw Failure(code: "window_closed", message: "That window is closed.") }
    return found
  }

  private func display(_ request: Fields) throws -> CGDirectDisplayID {
    let all = Capture.displays(), index = request.int("display") ?? 1
    guard index >= 1, index <= all.count else { throw Failure(code: "invalid_input", message: "This Mac has \(all.count) display\(all.count == 1 ? "" : "s").") }
    return all[index - 1]
  }

  func list() -> Fields {
    let usable = Windows.all().filter(Windows.usable)
    return ["apps": Windows.apps().compactMap { app -> Fields? in
      guard let name = app.localizedName else { return nil }
      return ["name": name, "active": app.isActive, "windows": usable.filter { $0.pid == app.processIdentifier && !$0.title.isEmpty }.map(\.fields)]
    }, "displays": Capture.displays().count]
  }

  func find(_ request: Fields) throws -> Fields {
    try requireAccessibility()
    if let window = try window(request) { return described(window) }
    guard let name = request.string("app") else { throw Failure(code: "invalid_input", message: "Name an app.") }
    if let app = Windows.running(name), let window = Windows.main(of: app) { return described(window) }
    return described(try Windows.open(name))
  }

  private func described(_ window: Window) -> Fields {
    let app = NSRunningApplication(processIdentifier: window.pid)
    return window.fields.merging(["app": app?.localizedName ?? window.app, "bundle": app?.bundleIdentifier ?? "",
      "others": Windows.all().filter { $0.pid == window.pid && $0.id != window.id && Windows.usable($0) && !$0.title.isEmpty }.map(\.fields)]) { $1 }
  }

  func look(_ request: Fields) throws -> Fields {
    var result: Fields = [:]
    let window = try self.window(request)
    if let window {
      Overlay.shared.use(window)
      result["window"] = described(window)
      if request.bool("controls") { result.merge(try Elements.read(window)) { $1 } }
    }
    if request.bool("picture") {
      try requireScreenRecording()
      let image: CGImage?, size: CGSize, key: String
      if let window {
        image = Capture.window(window.id); size = window.frame.size; key = "w\(window.id)"
        // A window Stage Manager set aside is drawn as a thumbnail, so its points wouldn't match.
        if let image, abs(Double(image.width) / Double(image.height) - size.width / size.height) > 0.03 { return result.merging(["hiddenWindow": true]) { $1 } }
      } else {
        let id = try display(request)
        image = Capture.display(id); size = CGDisplayBounds(id).size; key = "d\(request.int("display") ?? 1)"
      }
      guard let image, let picture = Capture.jpeg(image) else {
        if window != nil { return result.merging(["hiddenWindow": true]) { $1 } }
        throw Failure(code: "capture_failed", message: "The screen could not be captured. The display may be asleep or locked.")
      }
      pictures[key] = Picture(width: picture.number("width")!, height: picture.number("height")!, size: size)
      result["picture"] = picture
    }
    return result
  }

  // MARK: Acting

  /// Turns pixels of the latest picture into a point on the screen.
  private func point(_ x: Double, _ y: Double, _ request: Fields, _ window: Window?) throws -> CGPoint {
    let frame = try window?.frame ?? CGDisplayBounds(display(request))
    guard let picture = pictures[window.map { "w\($0.id)" } ?? "d\(request.int("display") ?? 1)"] else {
      throw Failure(code: "picture_required", message: "Coordinates need a picture first. Call again with picture: true and no actions, then use its pixels.")
    }
    guard x >= 0, y >= 0, x < picture.width, y < picture.height else {
      throw Failure(code: "invalid_input", message: "The point is outside the latest picture, which is \(Int(picture.width)) by \(Int(picture.height)).")
    }
    guard abs(picture.size.width - frame.width) < 1, abs(picture.size.height - frame.height) < 1 else {
      throw Failure(code: "stale_picture", message: "The window changed size since its picture, so nothing was done. Use the new picture.")
    }
    return CGPoint(x: frame.minX + (x + 0.5) * frame.width / picture.width, y: frame.minY + (y + 0.5) * frame.height / picture.height)
  }

  private func bringForward(_ window: Window) {
    let app = AXUIElementCreateApplication(window.pid)
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier != window.pid || Elements.focusedWindow(window.pid) != window.id else { return }
    Elements.set(app, kAXFrontmostAttribute, kCFBooleanTrue)
    if let element = Elements.window(window.id, window.pid) { try? Elements.perform(element, kAXRaiseAction) }
    let until = Date().addingTimeInterval(1)
    while Date() < until && NSWorkspace.shared.frontmostApplication?.processIdentifier != window.pid { pause(0.02) }
  }

  func act(_ request: Fields) throws -> Fields {
    try requireAccessibility()
    try Control.shared.check()
    let action = request["action"] as? Fields ?? [:]
    let window = try self.window(request)
    let real = window == nil || request.bool("real")
    let input = Input(window: window, real: real)
    let picture = { () -> [UInt8]? in
      (window.map { Capture.window($0.id) } ?? (try? self.display(request)).flatMap(Capture.display)).flatMap(Capture.print)
    }
    let before = picture(), focusedBefore = window.flatMap { Elements.focusedWindow($0.pid) }
    if let window {
      if real { Belief.release(); bringForward(window) } else { Overlay.shared.use(window) }
    }
    defer { if !real { Belief.releaseSoon(queue) } }

    var result: Fields = ["method": "control"]
    /// Input events, for what no control can do.
    func send(_ work: (Input) throws -> Void) rethrows {
      result["method"] = real ? "pointer" : "window"
      if let window, !real { Belief.hold(window) }
      try work(input)
    }
    let element = try action.string("ref").map(Elements.element)
    func place() throws -> CGPoint {
      if let element {
        if let window, let frame = Elements.frame(element), !window.frame.contains(CGPoint(x: frame.midX, y: frame.midY)) {
          try? Elements.perform(element, "AXScrollToVisible")
          pause(0.1)
        }
        guard let frame = Elements.frame(element), frame.width > 0 else { throw Failure(code: "no_place", message: "This control has no place on the screen.") }
        return CGPoint(x: frame.midX, y: frame.midY)
      }
      guard let x = action.number("x"), let y = action.number("y") else {
        if let window { return CGPoint(x: window.frame.midX, y: window.frame.midY) }
        throw Failure(code: "invalid_input", message: "This action needs ref, name, or x and y.")
      }
      return try point(x, y, request, window)
    }
    func show(_ element: AXUIElement) throws {
      if let at = try? place() { if real { Overlay.shared.follow(at) } else { pause(Overlay.shared.glide(to: at, in: window)) } }
      try Control.shared.check()
      Overlay.shared.press()
      _ = element
    }
    let holding = try action.string("holding").map(Keys.chords) ?? []

    switch action.string("do") {
    case "click":
      let button = action.string("button") ?? "left", count = action.int("count") ?? 1
      if let element, !real, holding.isEmpty, try press(element, button, count, show) { break }
      let at = try place()
      try send { input in try input.holding(holding) { try input.click(at, button: button, count: count, flags: $0) } }
    case "move":
      let at = try place()
      try send { try $0.travel(to: at) }
    case "drag":
      var path = try (action["path"] as? [Fields] ?? []).map { try point($0.number("x") ?? -1, $0.number("y") ?? -1, request, window) }
      if element != nil { path.insert(try place(), at: 0) }
      guard path.count >= 2 else { throw Failure(code: "invalid_input", message: "drag needs a path of at least two points.") }
      try send { input in try input.holding(holding) { try input.drag(path, flags: $0) } }
    case "scroll":
      let at = try place()
      try send { input in try input.holding(holding) { try input.scroll(at, direction: action.string("direction") ?? "down", amount: action.int("amount") ?? 5, flags: $0) } }
    case "type":
      let text = action.string("text") ?? ""
      if let element {
        if !focus(element) { let at = try place(); try send { try $0.click(at, button: "left", count: 1, flags: []) } } else { try show(element) }
      } else if action["x"] != nil {
        let at = try place()
        try send { try $0.click(at, button: "left", count: 1, flags: []) }
        pause(0.05)
      }
      if real || !insert(text, into: element ?? focused(window)) { try send { try $0.type(text) } }
    case "key":
      let chords = try Keys.chords(action.string("keys") ?? "")
      if let element { _ = focus(element) }
      try send { try $0.key(chords, hold: Double(action.int("ms") ?? 0) / 1000) }
    case "set":
      guard let element else { throw Failure(code: "invalid_input", message: "set needs ref or name.") }
      try show(element)
      try set(element, action.string("text") ?? "", send)
    case "select":
      guard let element else { throw Failure(code: "invalid_input", message: "select needs ref or name.") }
      try show(element)
      defer {
        pause(0.05)
        for _ in 0..<3 where Elements.isOpen(element) {
          try? send { try $0.key(Keys.chords("escape"), hold: 0) }
          let until = Date().addingTimeInterval(0.25)
          while Elements.isOpen(element) && Date() < until { pause(0.03) }
        }
      }
      try Elements.choose(element, action.string("option") ?? "")
    case "menu":
      guard let window else { throw Failure(code: "invalid_input", message: "menu needs an app.") }
      if !real { Belief.hold(window) }
      try Elements.menu(window.pid, action.strings("menu"))
    case "read":
      guard let element else { throw Failure(code: "invalid_input", message: "read needs ref or name.") }
      return ["method": "control", "changed": false, "text": Elements.fullText(element)]
    default: throw Failure(code: "invalid_input", message: "Unknown action.")
    }
    result["changed"] = settle(before, picture, quick: request.bool("more") && Self.staysInPlace(action, element))
    // A dialog or a new window the action opened is where the next one belongs.
    if let window, let now = Elements.focusedWindow(window.pid), now != focusedBefore, now != window.id { result["focus"] = Int(now) }
    return result
  }

  /// Uses the control itself, without any pointer. Returns false when only a real click will do.
  private func press(_ element: AXUIElement, _ button: String, _ count: Int, _ show: (AXUIElement) throws -> Void) throws -> Bool {
    let names = Elements.actions(element), role = Elements.role(element) ?? ""
    func perform(_ name: String) throws -> Bool {
      guard names.contains(name) else { return false }
      try show(element)
      try Elements.perform(element, name)
      return true
    }
    if button == "right" { return try perform(kAXShowMenuAction) }
    if button != "left" || count > 2 { return false }
    if count == 2 { return try perform("AXOpen") }
    if ["AXTextField", "AXTextArea", "AXComboBox"].contains(role) {
      guard focus(element) else { return false }
      try show(element)
      return true
    }
    if try perform(kAXPressAction) { return true }
    // A row in a list: choosing it is what a click does.
    var row: AXUIElement? = element
    for _ in 0..<3 where row != nil && Elements.role(row!) != "AXRow" { row = Elements.copy(row!, kAXParentAttribute).map { $0 as! AXUIElement } }
    if let row, Elements.role(row) == "AXRow", Elements.settable(row, kAXSelectedAttribute) {
      try show(element)
      return Elements.set(row, kAXSelectedAttribute, kCFBooleanTrue)
    }
    return false
  }

  private func focus(_ element: AXUIElement) -> Bool {
    if (Elements.copy(element, kAXFocusedAttribute) as? NSNumber)?.boolValue == true { return true }
    guard Elements.settable(element, kAXFocusedAttribute), Elements.set(element, kAXFocusedAttribute, kCFBooleanTrue) else { return false }
    let until = Date().addingTimeInterval(0.2)
    while Date() < until {
      if (Elements.copy(element, kAXFocusedAttribute) as? NSNumber)?.boolValue == true { return true }
      pause(0.01)
    }
    return false
  }

  private func focused(_ window: Window?) -> AXUIElement? {
    guard let window else { return nil }
    return Elements.copy(AXUIElementCreateApplication(window.pid), kAXFocusedUIElementAttribute).map { $0 as! AXUIElement }
  }

  /// Puts text at the cursor in one step. Returns false, with nothing typed, where an app doesn't support that.
  private func insert(_ text: String, into element: AXUIElement?) -> Bool {
    guard let element, !text.contains("\n") || Elements.role(element) == "AXTextArea", !text.contains("\t"),
          let before = Elements.copy(element, kAXValueAttribute) as? String,
          Elements.settable(element, kAXSelectedTextAttribute), Elements.set(element, kAXSelectedTextAttribute, text as CFString) else { return false }
    let until = Date().addingTimeInterval(0.25)
    while Date() < until {
      if Elements.copy(element, kAXValueAttribute) as? String != before { return true }
      pause(0.01)
    }
    return text.isEmpty
  }

  private func set(_ element: AXUIElement, _ text: String, _ send: ((Input) throws -> Void) throws -> Void) throws {
    let role = Elements.role(element) ?? "", now = Elements.copy(element, kAXValueAttribute)
    if let number = now as? NSNumber, !(now is String) {
      let wanted = ["on": 1.0, "true": 1, "off": 0, "false": 0][text.lowercased()] ?? Double(text)
      guard let wanted else { throw Failure(code: "invalid_input", message: "This control takes a number, or on and off.") }
      if number.doubleValue == wanted { return }
      if ["AXCheckBox", "AXRadioButton", "AXSwitch"].contains(role) { return try Elements.perform(element, kAXPressAction) }
      guard Elements.set(element, kAXValueAttribute, NSNumber(value: wanted)) else { throw Failure(code: "action_failed", message: "This control's value can't be set. Use click or key on it.") }
      return
    }
    let focusedNow = focus(element)
    if Elements.settable(element, kAXValueAttribute), Elements.set(element, kAXValueAttribute, text as CFString) {
      let until = Date().addingTimeInterval(0.2)
      while Date() < until {
        if Elements.copy(element, kAXValueAttribute) as? String == text { return }
        pause(0.01)
      }
    }
    guard focusedNow else { throw Failure(code: "action_failed", message: "This field can't be changed directly. Click it, then use key cmd+a and type.") }
    // Web pages often ignore a value set from outside, so this replaces it the way a person would.
    try send { input in
      try input.key(Keys.chords("cmd+a"), hold: 0)
      pause(0.03)
      if text.isEmpty { try input.key(Keys.chords("backspace"), hold: 0) } else { try input.type(text) }
    }
  }

  /// Whether an action never opens anything, so the next one in the same list can follow at once.
  private static func staysInPlace(_ action: Fields, _ element: AXUIElement?) -> Bool {
    switch action.string("do") {
    case "set", "scroll", "move", "drag": return true
    case "type": return !(action.string("text") ?? "").contains("\n")
    case "click": return element.flatMap(Elements.role).map { [kAXTextFieldRole, kAXTextAreaRole, kAXCheckBoxRole, kAXRadioButtonRole].contains($0) } ?? false
    default: return false
    }
  }

  /// Waits until the window stops changing, at most about a second, and says whether the action changed it at all.
  private func settle(_ before: [UInt8]?, _ picture: () -> [UInt8]?, quick: Bool) -> Bool {
    let start = Date()
    var last = before, calm = 0, changed = false
    while Date().timeIntervalSince(start) < 1.1 {
      pause(0.03)
      if Control.shared.isStopped { break }
      let now = picture()
      if now == nil { return before != nil }
      if Capture.difference(before, now) > 0 { changed = true }
      if quick && (changed || Date().timeIntervalSince(start) > 0.12) { break }
      calm = Capture.difference(last, now) <= 2 ? calm + 1 : 0
      last = now
      // An app that hasn't reacted yet gets a little longer.
      if calm >= 2 && Date().timeIntervalSince(start) > (changed ? 0.08 : 0.3) { break }
    }
    return changed
  }
}
