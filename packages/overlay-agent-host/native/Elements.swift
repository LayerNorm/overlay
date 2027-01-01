import AppKit
import ApplicationServices

/// An app's controls, read and used through the accessibility API in this process. A control keeps its ref for as long
/// as it exists, so the agent can use one from an earlier answer and only changed lines have to be sent again.
enum Elements {
  struct Node {
    var depth: Int
    var role: String
    var name: String
    var value: String?
    var states: [String]
    var ref: Int?

    var fields: Fields {
      var fields: Fields = ["depth": depth, "role": role, "name": name]
      if let value { fields["value"] = value }
      if !states.isEmpty { fields["states"] = states }
      if let ref { fields["ref"] = "e\(ref)" }
      return fields
    }
  }

  private struct Key: Hashable {
    let element: AXUIElement
    static func == (a: Key, b: Key) -> Bool { CFEqual(a.element, b.element) }
    func hash(into hasher: inout Hasher) { hasher.combine(CFHash(element)) }
  }

  // Used on the work queue only.
  private static var refs: [Key: Int] = [:]
  private static var elements: [Int: AXUIElement] = [:]
  private static var next = 1
  private static var prepared: Set<pid_t> = []
  private static var distant: [CGWindowID: AXUIElement] = [:]

  private static func ref(_ element: AXUIElement) -> Int {
    let key = Key(element: element)
    if let known = refs[key] { return known }
    if refs.count > 30_000 { refs.removeAll(); elements.removeAll() }
    defer { next += 1 }
    refs[key] = next
    elements[next] = element
    return next
  }

  static func element(_ ref: String) throws -> AXUIElement {
    guard ref.hasPrefix("e"), let number = Int(ref.dropFirst()), let element = elements[number], role(element) != nil else {
      throw Failure(code: "stale_ref", message: "\(ref) is no longer there, so nothing was done. Use a ref or name from the newest state.")
    }
    return element
  }

  // MARK: Attributes

  static func copy(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
  }
  static func role(_ element: AXUIElement) -> String? { copy(element, kAXRoleAttribute) as? String }
  static func children(_ element: AXUIElement) -> [AXUIElement] { copy(element, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
  static func actions(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    return AXUIElementCopyActionNames(element, &names) == .success ? names as? [String] ?? [] : []
  }
  static func settable(_ element: AXUIElement, _ name: String) -> Bool {
    var answer = DarwinBoolean(false)
    return AXUIElementIsAttributeSettable(element, name as CFString, &answer) == .success && answer.boolValue
  }
  @discardableResult static func set(_ element: AXUIElement, _ name: String, _ value: CFTypeRef) -> Bool {
    AXUIElementSetAttributeValue(element, name as CFString, value) == .success
  }
  static func frame(_ element: AXUIElement) -> CGRect? {
    rect(copy(element, kAXPositionAttribute), copy(element, kAXSizeAttribute))
  }
  private static func rect(_ position: CFTypeRef?, _ size: CFTypeRef?) -> CGRect? {
    guard let position, let size, CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero, extent = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &origin), AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
    return CGRect(origin: origin, size: extent)
  }

  /// A press can open a dialog that answers only when it closes, so taking too long counts as done.
  static func perform(_ element: AXUIElement, _ action: String) throws {
    AXUIElementSetMessagingTimeout(element, 1)
    let result = AXUIElementPerformAction(element, action as CFString)
    AXUIElementSetMessagingTimeout(element, 0)
    if result != .success && result != .cannotComplete {
      throw Failure(code: "action_failed", message: "The app refused this action on that control (\(result.rawValue)).")
    }
  }

  // MARK: Windows

  /// Apps built on Chromium describe their content only after something asks for it.
  private static func prepare(_ pid: pid_t) -> Bool {
    guard !prepared.contains(pid) else { return false }
    prepared.insert(pid)
    let app = AXUIElementCreateApplication(pid)
    let electron = AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success
    let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? ""
    let browsers = ["com.google.Chrome", "com.brave.Browser", "com.microsoft.edgemac", "company.thebrowser", "org.chromium", "com.vivaldi", "com.operasoftware"]
    if browsers.contains(where: bundle.hasPrefix) { return set(app, "AXEnhancedUserInterface", kCFBooleanTrue) }
    return electron
  }

  static func number(_ window: AXUIElement) -> CGWindowID? {
    var id: UInt32 = 0
    return Private.windowOfElement?(window, &id) == .success && id != 0 ? id : nil
  }

  static func focusedWindow(_ pid: pid_t) -> CGWindowID? {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 1)
    for name in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
      guard let found = copy(app, name), CFGetTypeID(found) == AXUIElementGetTypeID() else { continue }
      var window = found as! AXUIElement
      // A sheet belongs to the window under it, which is the one a person means.
      while role(window) == kAXSheetRole, let parent = copy(window, kAXParentAttribute), CFGetTypeID(parent) == AXUIElementGetTypeID() { window = parent as! AXUIElement }
      if let id = number(window) { return id }
    }
    return nil
  }

  static func window(_ id: CGWindowID, _ pid: pid_t) -> AXUIElement? {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 2)
    if let found = (copy(app, kAXWindowsAttribute) as? [AXUIElement] ?? []).first(where: { number($0) == id }) { return found }
    if let known = distant[id], role(known) != nil { return known }
    // An app lists only the windows of the desktop in front. The others can be found by trying the ids it hands out.
    guard let create = Private.elementFromToken else { return nil }
    let until = Date().addingTimeInterval(0.25)
    for candidate in UInt64(0)..<2000 where Date() < until {
      var token = Data()
      withUnsafeBytes(of: pid) { token.append(contentsOf: $0) }
      withUnsafeBytes(of: Int32(0)) { token.append(contentsOf: $0) }
      withUnsafeBytes(of: Int32(0x636f636f)) { token.append(contentsOf: $0) }
      withUnsafeBytes(of: candidate) { token.append(contentsOf: $0) }
      guard let element = create(token as CFData)?.takeRetainedValue(), role(element) == kAXWindowRole, number(element) == id else { continue }
      distant[id] = element
      return element
    }
    return nil
  }

  static func at(_ point: CGPoint, _ pid: pid_t) -> AXUIElement? {
    var found: AXUIElement?
    return AXUIElementCopyElementAtPosition(AXUIElementCreateApplication(pid), Float(point.x), Float(point.y), &found) == .success ? found : nil
  }

  // MARK: Reading

  private static let wanted = [
    kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXEnabledAttribute,
    kAXFocusedAttribute, kAXSelectedAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXExpandedAttribute,
    kAXPlaceholderValueAttribute, kAXHelpAttribute, kAXChildrenAttribute,
  ]
  private static let named = [
    "AXButton": "button", "AXCheckBox": "checkbox", "AXRadioButton": "radio button", "AXPopUpButton": "pop-up button",
    "AXMenuButton": "menu button", "AXTextField": "text field", "AXTextArea": "text area", "AXComboBox": "combo box", "AXLink": "link",
    "AXSlider": "slider", "AXIncrementor": "stepper", "AXMenuItem": "menu item", "AXMenuBarItem": "menu", "AXRow": "row", "AXCell": "cell",
    "AXDisclosureTriangle": "disclosure", "AXColorWell": "color", "AXDateField": "date", "AXTimeField": "time", "AXSwitch": "switch",
  ]
  private static let subroles = [
    "AXCloseButton": ("button", "Close window"), "AXMinimizeButton": ("button", "Minimize window"), "AXZoomButton": ("button", "Zoom window"),
    "AXFullScreenButton": ("button", "Full screen"), "AXSearchField": ("search field", ""), "AXSecureTextField": ("password field", ""),
    "AXTabButton": ("tab", ""), "AXSwitch": ("switch", ""), "AXToggle": ("toggle", ""),
  ]
  private static let places = [
    "AXWindow": "window", "AXSheet": "sheet", "AXDialog": "dialog", "AXToolbar": "toolbar", "AXTabGroup": "tabs", "AXTable": "table",
    "AXOutline": "outline", "AXList": "list", "AXWebArea": "page", "AXMenu": "menu list", "AXPopover": "popover", "AXHeading": "heading",
    "AXScrollArea": "scroll area", "AXBrowser": "columns",
  ]

  private final class Reading {
    let clip: CGRect?
    let until: Date
    var visited = 0
    var hidden = 0
    var cut = false
    init(clip: CGRect?, seconds: Double) { self.clip = clip; until = Date().addingTimeInterval(seconds) }
    var spent: Bool {
      if !cut && (visited > 5000 || Date() > until) { cut = true }
      return cut
    }
  }

  private static func text(_ value: Any?, _ limit: Int = 300) -> String {
    let string: String
    if let plain = value as? String { string = plain }
    else if let rich = value as? NSAttributedString { string = rich.string }
    else { return "" }
    let clean = string.trimmingCharacters(in: .whitespacesAndNewlines)
    return clean.count > limit ? clean.prefix(limit) + "… (\(clean.count) characters)" : clean
  }

  /// The controls and text inside an element. Unnamed groups disappear, and a row or button takes its name from the text in it.
  private static func read(_ element: AXUIElement, _ reading: Reading, within outer: CGRect? = nil) -> [Node] {
    if reading.spent { return [] }
    reading.visited += 1
    var raw: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(element, wanted as CFArray, [], &raw) == .success, let list = raw as? [AnyObject], list.count == wanted.count else { return [] }
    func get(_ index: Int) -> AnyObject? {
      let value = list[index]
      if value is NSNull { return nil }
      return CFGetTypeID(value) == AXValueGetTypeID() && AXValueGetType(value as! AXValue) == .axError ? nil : value
    }
    let role = get(0) as? String ?? "", subrole = get(1) as? String ?? ""
    let area = rect(get(8), get(9))
    var clip = outer ?? reading.clip
    if let clip, let area, area.width > 0, area.height > 0, !clip.intersects(area), role != "AXMenu", role != "AXMenuItem" {
      reading.hidden += 1
      return []
    }

    if role == "AXScrollBar" { return [] }
    // What is scrolled out of sight inside a list can't be seen either.
    if role == "AXScrollArea", let outer = clip, let area, area.width > 0 { clip = outer.intersection(area) }

    // Long lists say which rows can be seen, which saves reading thousands of others.
    var inside = get(13) as? [AXUIElement] ?? []
    if inside.count > 60 {
      for name in [kAXVisibleRowsAttribute, kAXVisibleChildrenAttribute] {
        if let visible = copy(element, name) as? [AXUIElement], !visible.isEmpty { reading.hidden += inside.count - visible.count; inside = visible; break }
      }
    }
    var kids: [Node] = []
    for child in inside where !reading.spent { kids += read(child, reading, within: clip) }

    var name = text(get(2))
    if name.isEmpty { name = text(get(3)) }
    let special = subroles[subrole]
    if role == "AXStaticText" {
      let words = text(get(4)).isEmpty ? name : text(get(4))
      return words.isEmpty ? kids : [Node(depth: 0, role: "text", name: words, value: nil, states: [], ref: nil)]
    }
    var kind = special?.0 ?? named[role]
    if kind == nil, !name.isEmpty, role == "AXGroup" || role == "AXImage", actions(element).contains(kAXPressAction) { kind = role == "AXImage" ? "image button" : "button" }
    if let kind {
      if name.isEmpty { name = special?.1 ?? "" }
      if kind == "cell" && kids.allSatisfy({ $0.ref == nil }) && name.isEmpty { return kids }
      let words = kids.filter { $0.ref == nil && $0.role == "text" }.map(\.name)
      if kind == "row" || kind == "cell" {
        // A row's own text fields only repeat what the row says, unless one is being edited.
        let fields = kids.filter { $0.role == "text field" && !$0.states.contains("focused") }
        if name.isEmpty { name = (fields.compactMap(\.value) + words).prefix(6).joined(separator: " · ") }
        kids.removeAll { $0.role == "text" || ($0.role == "text field" && !$0.states.contains("focused")) || ($0.role == "cell" && $0.name.isEmpty) }
      } else {
        if name.isEmpty { name = words.prefix(4).joined(separator: " ") }
        kids.removeAll { $0.role == "text" && name.contains($0.name) }
      }
      if name.isEmpty, let label = copy(element, kAXTitleUIElementAttribute), CFGetTypeID(label) == AXUIElementGetTypeID() {
        name = text(copy(label as! AXUIElement, kAXValueAttribute) ?? copy(label as! AXUIElement, kAXTitleAttribute))
      }
      if name.isEmpty { name = text(get(11)) }
      if name.isEmpty { name = text(get(12), 120) }
      var states: [String] = []
      var value: String?
      if kind == "password field" { value = text(get(4)).isEmpty ? "" : "(hidden)" }
      else if ["checkbox", "radio button", "switch", "toggle", "tab"].contains(kind), let on = get(4) as? NSNumber {
        states.append(on.intValue == 1 ? (kind == "tab" || kind == "radio button" ? "selected" : "on") : on.intValue == 2 ? "mixed" : "off")
        if kind == "tab" && on.intValue != 1 { states.removeLast() }
      } else if let amount = get(4) as? NSNumber { value = amount.stringValue }
      else {
        let words = text(get(4), 600)
        if !words.isEmpty && words != name { value = words }
      }
      if (get(5) as? NSNumber)?.boolValue == false { states.append("disabled") }
      if (get(6) as? NSNumber)?.boolValue == true { states.append("focused") }
      if (get(7) as? NSNumber)?.boolValue == true && !states.contains("selected") { states.append("selected") }
      // Chromium calls every control on a page collapsed.
      if let open = (get(10) as? NSNumber)?.boolValue, open || !["button", "text field", "menu item", "checkbox", "radio button", "link"].contains(kind) { states.append(open ? "expanded" : "collapsed") }
      for index in kids.indices { kids[index].depth += 1 }
      return [Node(depth: 0, role: kind, name: name, value: value, states: states, ref: ref(element))] + kids
    }
    if let place = places[role], !name.isEmpty || ["AXSheet", "AXMenu", "AXPopover", "AXToolbar"].contains(role) {
      if role == "AXHeading" {
        let title = name.isEmpty ? kids.map(\.name).joined(separator: " ") : name
        return [Node(depth: 0, role: place, name: title, value: nil, states: [], ref: nil)] + kids.filter { $0.ref != nil }
      }
      if kids.isEmpty { return [] }
      for index in kids.indices { kids[index].depth += 1 }
      return [Node(depth: 0, role: place, name: name, value: nil, states: [], ref: nil)] + kids
    }
    return kids
  }

  /// A menu that is open in the app, which is a window of its own.
  private static func openMenus(_ pid: pid_t) -> [AXUIElement] {
    Windows.all(layers: 101...101).filter { $0.pid == pid && $0.onScreen }.compactMap { menu in
      var element = at(CGPoint(x: menu.frame.midX, y: menu.frame.midY), pid)
      var steps = 0
      while let current = element, role(current) != kAXMenuRole, steps < 6 {
        element = copy(current, kAXParentAttribute).map { $0 as! AXUIElement }
        steps += 1
      }
      return element
    }
  }

  static func read(_ window: Window) throws -> Fields {
    try requireAccessibility()
    let fresh = prepare(window.pid)
    guard var root = self.window(window.id, window.pid) else { return ["nodes": [Fields](), "hidden": 0, "cut": false] }
    // Nothing behind an open sheet can be used.
    if let sheet = children(root).last(where: { role($0) == kAXSheetRole }) { root = sheet }
    var reading = Reading(clip: window.frame, seconds: 1.5)
    var nodes = read(root, reading)
    // Content that was just asked for takes a moment to arrive.
    let until = Date().addingTimeInterval(fresh ? 1.2 : 0)
    while Date() < until && nodes.filter({ $0.ref != nil }).count < 12 {
      pause(0.1)
      reading = Reading(clip: window.frame, seconds: 1.5)
      nodes = read(root, reading)
    }
    for menu in openMenus(window.pid) { nodes += [Node(depth: 0, role: "open menu", name: "", value: nil, states: [], ref: nil)] + read(menu, Reading(clip: nil, seconds: 0.5)) }
    return ["nodes": nodes.map(\.fields), "hidden": reading.hidden, "cut": reading.cut]
  }

  static func fullText(_ element: AXUIElement) -> String {
    for name in [kAXValueAttribute, kAXSelectedTextAttribute, kAXTitleAttribute, kAXDescriptionAttribute] {
      let words = text(copy(element, name), 20_000)
      if !words.isEmpty { return role(element) == "AXTextField" && copy(element, kAXSubroleAttribute) as? String == "AXSecureTextField" ? "(hidden)" : words }
    }
    return read(element, Reading(clip: nil, seconds: 1)).map(\.name).joined(separator: "\n")
  }

  // MARK: Menus and choices

  private static func pick(_ items: [AXUIElement], _ wanted: String) -> AXUIElement? {
    var best: (AXUIElement, Int)?
    for item in items { let fit = Windows.fit(wanted, optionName(item)); if fit > best?.1 ?? 0 { best = (item, fit) } }
    return best?.0
  }

  /// Uses a menu bar command by its path, without opening the menu or bringing the app forward.
  static func menu(_ pid: pid_t, _ path: [String]) throws {
    guard let bar = copy(AXUIElementCreateApplication(pid), kAXMenuBarAttribute) else { throw Failure(code: "not_found", message: "This app has no menu bar.") }
    var items = children(bar as! AXUIElement)
    for (index, step) in path.enumerated() {
      guard let item = pick(items, step) else {
        let titles = items.map { text(copy($0, kAXTitleAttribute)) }.filter { !$0.isEmpty }.prefix(50).joined(separator: ", ")
        throw Failure(code: "not_found", message: "There is no \"\(step)\" in this menu. It has: \(titles).")
      }
      if index == path.count - 1 {
        // An app checks its commands again a moment after it believes it is in front.
        let until = Date().addingTimeInterval(0.4)
        while (copy(item, kAXEnabledAttribute) as? NSNumber)?.boolValue == false && Date() < until { pause(0.04) }
        if (copy(item, kAXEnabledAttribute) as? NSNumber)?.boolValue == false { throw Failure(code: "disabled", message: "\"\(step)\" can't be used right now.") }
        return try perform(item, kAXPressAction)
      }
      items = children(item).flatMap(children)
      // Some apps fill a menu only when it opens.
      if items.isEmpty { try perform(item, kAXPressAction); pause(0.15); items = children(item).flatMap(children) }
    }
  }

  /// Chooses an option of a pop-up button, or of a group of tabs or radio buttons.
  static func choose(_ element: AXUIElement, _ option: String) throws {
    if let direct = pick(children(element), option), role(element) != "AXPopUpButton" && role(element) != "AXMenuButton" { return try perform(direct, kAXPressAction) }
    if Windows.fit(option, text(copy(element, kAXValueAttribute))) == 4 { return }
    // Pressing one that is open already would choose whatever is under the highlight.
    if !isOpen(element) { try perform(element, kAXPressAction) }
    let until = Date().addingTimeInterval(1.5)
    var titles: [String] = []
    while Date() < until {
      var pid: pid_t = 0
      AXUIElementGetPid(element, &pid)
      // The open menu first: choosing there also closes it. A web page repeats its options a few levels down.
      let items = options(openMenus(pid), 4) + options(children(element), 4)
      if let item = pick(items, option) {
        try perform(item, kAXPressAction)
        return
      }
      titles = items.map(optionName).filter { !$0.isEmpty }
      pause(0.05)
    }
    for menu in children(element) where role(menu) == kAXMenuRole { try? perform(menu, kAXCancelAction) }
    throw Failure(code: "not_found", message: "There is no option \"\(option)\"." + (titles.isEmpty ? "" : " It has: \(titles.prefix(50).joined(separator: ", "))."))
  }

  /// Whether its list is open. Chromium leaves it open after a choice and ignores a request to close it.
  static func isOpen(_ element: AXUIElement) -> Bool { (copy(element, kAXExpandedAttribute) as? NSNumber)?.boolValue == true }

  private static func options(_ list: [AXUIElement], _ depth: Int) -> [AXUIElement] {
    list.flatMap { element -> [AXUIElement] in
      if role(element) == kAXMenuItemRole { return [element] }
      return depth > 0 ? options(children(element), depth - 1) : []
    }
  }

  private static func optionName(_ element: AXUIElement) -> String {
    for name in [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute] { let words = text(copy(element, name)); if !words.isEmpty { return words } }
    return ""
  }
}
