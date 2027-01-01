import AppKit

struct Window {
  let id: CGWindowID
  let pid: pid_t
  let app: String
  let title: String
  let frame: CGRect
  let onScreen: Bool
  let layer: Int

  var fields: Fields {
    ["id": Int(id), "pid": Int(pid), "app": app, "title": title, "onScreen": onScreen,
     "x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height]
  }
}

enum Windows {
  /// Every window an app shows a person, front to back, including those on other desktops.
  static func all(layers: ClosedRange<Int> = 0...0) -> [Window] {
    let list = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [Fields] ?? []
    return list.compactMap { info in
      guard let id = info.int(kCGWindowNumber as String), let pid = info.int(kCGWindowOwnerPID as String),
            let bounds = info[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: bounds),
            let layer = info.int(kCGWindowLayer as String), layers.contains(layer),
            (info.number(kCGWindowAlpha as String) ?? 1) > 0.01 else { return nil }
      return Window(id: CGWindowID(id), pid: pid_t(pid), app: info.string(kCGWindowOwnerName as String) ?? "",
                    title: info.string(kCGWindowName as String) ?? "", frame: frame,
                    onScreen: info.bool(kCGWindowIsOnscreen as String), layer: layer)
    }
  }

  /// Apps keep menu bar strips and helper windows around that no person sees as a window.
  static func usable(_ window: Window) -> Bool { window.frame.width >= 80 && window.frame.height >= 50 }

  static func find(_ id: CGWindowID) -> Window? { all(layers: Int(Int32.min)...Int(Int32.max)).first { $0.id == id } }

  static func apps() -> [NSRunningApplication] {
    NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !$0.isTerminated }
  }

  private static func plain(_ name: String) -> String {
    name.lowercased().replacingOccurrences(of: ".app", with: "").filter { $0.isLetter || $0.isNumber }
  }

  /// How well a name fits what the agent asked for; 0 is no match. "chrome" finds Google Chrome, "VSCode" finds Code.
  static func fit(_ wanted: String, _ name: String) -> Int {
    let a = plain(wanted), b = plain(name)
    if a.isEmpty || b.isEmpty { return 0 }
    if a == b { return 4 }
    if b.hasPrefix(a) { return 3 }
    if b.contains(a) { return 2 }
    return b.count >= 4 && a.contains(b) ? 1 : 0
  }

  static func running(_ wanted: String) -> NSRunningApplication? {
    apps().map { app in
      (app, max(fit(wanted, app.localizedName ?? ""), fit(wanted, app.bundleURL?.deletingPathExtension().lastPathComponent ?? ""),
                app.bundleIdentifier?.lowercased() == wanted.lowercased() ? 5 : 0))
    }.filter { $0.1 > 0 }.max { $0.1 < $1.1 }?.0
  }

  static func installed(_ wanted: String) -> URL? {
    if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: wanted) { return url }
    let folders = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities",
                   "/System/Library/CoreServices/Applications", "/System/Library/CoreServices", NSHomeDirectory() + "/Applications"]
    var best: (URL, Int)?
    for folder in folders {
      for name in (try? FileManager.default.contentsOfDirectory(atPath: folder)) ?? [] where name.hasSuffix(".app") {
        let score = fit(wanted, String(name.dropLast(4)))
        if score > (best?.1 ?? 0) { best = (URL(fileURLWithPath: folder).appendingPathComponent(name), score) }
      }
    }
    return best?.0
  }

  /// The window a person would mean by this app: its focused one, else its largest, on this desktop first.
  static func main(of app: NSRunningApplication) -> Window? {
    let pid = app.processIdentifier
    let windows = all().filter { $0.pid == pid && usable($0) }
    let focused = Elements.focusedWindow(pid).flatMap { id in all(layers: 0...200).first { $0.id == id && $0.pid == pid } }
    if let focused, usable(focused) { return focused }
    let area = { (window: Window) in window.frame.width * window.frame.height }
    return windows.max { ($0.onScreen ? 1 : 0, $0.title.isEmpty ? 0 : 1, area($0)) < ($1.onScreen ? 1 : 0, $1.title.isEmpty ? 0 : 1, area($1)) }
  }

  /// Starts the app if it isn't running, without bringing it forward, and waits for its window.
  static func open(_ wanted: String) throws -> Window {
    var app = running(wanted)
    if app == nil || main(of: app!) == nil {
      guard let url = app?.bundleURL ?? installed(wanted) else {
        let names = apps().compactMap(\.localizedName).joined(separator: ", ")
        throw Failure(code: "not_found", message: "No app called \"\(wanted)\" is on this Mac. Open now: \(names).")
      }
      let options = NSWorkspace.OpenConfiguration()
      options.activates = false
      options.addsToRecentItems = false
      let done = DispatchSemaphore(value: 0)
      var problem: Error?
      NSWorkspace.shared.openApplication(at: url, configuration: options) { opened, error in
        if let opened { app = opened }
        problem = error
        done.signal()
      }
      if done.wait(timeout: .now() + 15) == .timedOut { throw Failure(code: "app_slow", message: "\(wanted) did not open in time. Try again in a moment.") }
      if let problem { throw Failure(code: "open_failed", message: "\(wanted) could not be opened: \(problem.localizedDescription)") }
    }
    let until = Date().addingTimeInterval(8)
    while Date() < until {
      if let app, let window = main(of: app) { return window }
      pause(0.05)
    }
    throw Failure(code: "no_window", message: "\(app?.localizedName ?? wanted) is running but has no window. "
      + "Use a menu action such as File > New Window, or key cmd+n.")
  }
}
