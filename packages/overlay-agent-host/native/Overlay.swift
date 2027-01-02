import AppKit
import SwiftUI

/// A window over everything else that never takes focus from the app the person is using.
private final class Panel: NSPanel {
  init(clicks: Bool) {
    super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    isOpaque = false
    backgroundColor = .clear
    hasShadow = false
    ignoresMouseEvents = !clicks
    hidesOnDeactivate = false
    isReleasedWhenClosed = false
    level = .screenSaver
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
  }
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
  override func constrainFrameRect(_ frame: NSRect, to screen: NSScreen?) -> NSRect { frame }
}

private final class FirstClick<Content: View>: NSHostingView<Content> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// What the person sees while an agent uses their computer: its cursor, a status pill, and a border when it has the
/// real pointer and keyboard. Everything here runs on the main thread.
final class Overlay {
  static let shared = Overlay()
  static var still: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

  let status = Status()
  /// Told about Stop, Continue and the answer to the permission card.
  var tell: (String) -> Void = { _ in }

  private let pill = Panel(clicks: true)
  private let cursor = Panel(clicks: false)
  private let edge = Panel(clicks: false)
  private var borders: [Panel] = []
  private let arrow = CAShapeLayer(), ripple = CAShapeLayer(), chip = CALayer(), words = CATextLayer(), ring = CAShapeLayer(), eyes = CAShapeLayer()
  private let canvas = NSView()
  private var host: NSView?
  /// The tip of the cursor on the screen, from the top left.
  private var tip: CGPoint?
  private var moving: Timer?
  private var tracking: Timer?
  private var closing: DispatchWorkItem?
  private var target: Window?
  private let margin = CGPoint(x: 30, y: 30)

  // The person's own input during full control.
  private var tap: CFMachPort?
  private var moved = 0.0
  private var movedSince = Date.distantPast
  private var resume: DispatchWorkItem?

  private init() {}

  // MARK: Phases

  func show(_ phase: Phase, app: String? = nil, intent: String? = nil, step: String? = nil, result: String? = nil) {
    closing?.cancel()
    let before = status.phase
    if let app { status.app = app }
    if let intent { status.intent = intent }
    if let step, !step.isEmpty, status.steps.last != step { status.steps = (status.steps + [step]).suffix(5) }
    if let result { status.result = result }
    if before == .idle || before == .done || before == .stopped { status.steps = step.map { $0.isEmpty ? [] : [$0] } ?? [] ; status.open = false }
    status.phase = phase
    if host == nil {
      let view = FirstClick(rootView: Pill(status: status) { [weak self] in self?.chose($0) })
      view.sizingOptions = [.intrinsicContentSize]
      pill.contentView = view
      host = view
      draw()
    }
    let working = phase == .full || phase == .background || phase == .paused || phase == .asking
    if phase == .full || phase == .paused { border(dim: phase == .paused); listen(true) } else { border(dim: nil); listen(false) }
    if !working { hideCursor() } else { style() }
    if phase != .background { edge.orderOut(nil) }
    place()
    if phase == .done || phase == .stopped {
      let close = DispatchWorkItem { [weak self] in self?.hide() }
      closing = close
      DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: close)
    }
  }

  func hide() {
    status.phase = .idle
    fade(pill, in: false)
    edge.orderOut(nil)
    hideCursor()
    border(dim: nil)
    listen(false)
    target = nil
  }

  private func chose(_ choice: String) {
    switch choice {
    case "stop": stop()
    case "continue": goOn()
    case "close": hide()
    default: tell(choice)
    }
  }

  private func stop() {
    Control.shared.isStopped = true
    Control.shared.personActive = false
    tell("stop")
    show(.stopped)
  }

  private func place() {
    guard let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? NSScreen.main else { return }
    // After SwiftUI has laid out the new words.
    DispatchQueue.main.async { [self] in
      guard status.phase != .idle, let host else { return }
      let size = host.fittingSize
      pill.setFrame(CGRect(x: screen.frame.midX - size.width / 2, y: screen.visibleFrame.maxY - size.height + 14, width: size.width, height: size.height), display: true)
      fade(pill, in: true)
    }
  }

  private func fade(_ panel: NSPanel, in visible: Bool) {
    if visible {
      if !panel.isVisible { panel.alphaValue = 0 }
      panel.orderFrontRegardless()
    }
    NSAnimationContext.runAnimationGroup({ context in
      context.duration = Overlay.still ? 0 : 0.14
      panel.animator().alphaValue = visible ? 1 : 0
    }, completionHandler: { if !visible && panel.alphaValue < 0.01 { panel.orderOut(nil) } })
  }

  // MARK: Cursor

  private func draw() {
    canvas.wantsLayer = true
    cursor.contentView = canvas
    guard let root = canvas.layer else { return }
    ripple.path = CGPath(ellipseIn: CGRect(x: -14, y: -14, width: 28, height: 28), transform: nil)
    ripple.position = CGPoint(x: margin.x, y: 90 - margin.y)
    ripple.opacity = 0
    root.addSublayer(ripple)
    // The path's tip is at 3.1, 3.1 in a 24-point box that grows downward.
    var place = CGAffineTransform(translationX: margin.x - 3.1, y: 90 - margin.y + 3.1).scaledBy(x: 1, y: -1)
    arrow.path = Look.arrow.copy(using: &place)
    arrow.lineWidth = 1.5
    arrow.lineJoin = .round
    arrow.shadowOpacity = 0.25
    arrow.shadowRadius = 3
    arrow.shadowOffset = CGSize(width: 0, height: -2)
    root.addSublayer(arrow)
    chip.cornerRadius = 13
    chip.shadowOpacity = 0.16
    chip.shadowRadius = 4
    chip.shadowOffset = CGSize(width: 0, height: -2)
    root.addSublayer(chip)
    for (layer, path) in [(ring, Look.ring), (eyes, Look.eyes)] {
      var small = CGAffineTransform(translationX: 8, y: 20).scaledBy(x: 14 / 937.6, y: -14 / 937.6)
      layer.path = path.copy(using: &small)
      layer.fillRule = .evenOdd
      chip.addSublayer(layer)
    }
    words.fontSize = 12
    words.font = NSFont.systemFont(ofSize: 12, weight: .medium)
    words.truncationMode = .end
    words.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
    chip.addSublayer(words)
  }

  private func style() {
    let dark = NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    let full = status.phase == .full || status.phase == .paused
    let label = status.phase == .paused || status.phase == .asking ? "Waiting for you" : status.intent
    let width = min(240, ceil((label as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium)]).width) + 2)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    NSApp.effectiveAppearance.performAsCurrentDrawingAppearance {
      arrow.fillColor = (full ? Look.blue : dark ? NSColor(srgbRed: 0.957, green: 0.957, blue: 0.961, alpha: 1) : NSColor(srgbRed: 0.153, green: 0.153, blue: 0.165, alpha: 1)).cgColor
      arrow.strokeColor = (full || !dark ? NSColor.white : NSColor(srgbRed: 0.153, green: 0.153, blue: 0.165, alpha: 1)).cgColor
      ripple.fillColor = (full ? Look.blue : Look.quiet).withAlphaComponent(0.35).cgColor
      chip.backgroundColor = (full ? Look.blue : Look.surface).cgColor
      let ink = full ? NSColor.white : Look.text
      words.foregroundColor = ink.cgColor
      ring.fillColor = ink.cgColor
      eyes.fillColor = ink.cgColor
    }
    words.string = label
    words.frame = CGRect(x: 27, y: 5, width: width, height: 16)
    chip.frame = CGRect(x: margin.x + 25, y: 90 - margin.y - 2 - 26, width: width + 37, height: 26)
    chip.isHidden = label.isEmpty
    CATransaction.commit()
  }

  private func put(_ point: CGPoint) {
    tip = point
    let corner = flipped(CGRect(x: point.x - margin.x, y: point.y - margin.y, width: 340, height: 90))
    cursor.setFrame(corner, display: false)
  }

  private func hideCursor() {
    moving?.invalidate()
    fade(cursor, in: false)
    tip = nil
  }

  /// Keeps Overlay's cursor on the real pointer.
  func follow(_ point: CGPoint) {
    DispatchQueue.main.async { [self] in
      guard status.phase != .idle, real || tip != nil else { return }
      moving?.invalidate()
      put(point)
      if !cursor.isVisible || cursor.alphaValue < 1 { fade(cursor, in: true) }
    }
  }
  private var real: Bool { status.phase == .full || status.phase == .paused }

  /// Starts the cursor toward a point of a window and says how long it takes to arrive.
  func glide(to point: CGPoint, in window: Window?) -> Double {
    onMain { [self] in
      guard status.phase != .idle else { return 0 }
      guard window?.onScreen != false else { fade(cursor, in: false); return 0 }
      let start = tip ?? CGPoint(x: window?.frame.midX ?? point.x, y: window?.frame.midY ?? point.y)
      let distance = hypot(point.x - start.x, point.y - start.y)
      moving?.invalidate()
      fade(cursor, in: true)
      if Overlay.still || distance < 3 { put(point); return 0 }
      let duration = min(0.26, 0.1 + distance / 5000)
      // A slight bow, like a hand moving.
      let bow = min(18, distance * 0.05), across = CGPoint(x: -(point.y - start.y) / distance * bow, y: (point.x - start.x) / distance * bow)
      let began = Date()
      put(start)
      let timer = Timer(timeInterval: 1.0 / 120, repeats: true) { [weak self] timer in
        let t = min(1, Date().timeIntervalSince(began) / duration), eased = 1 - pow(1 - t, 3), arc = sin(eased * .pi)
        self?.put(CGPoint(x: start.x + (point.x - start.x) * eased + across.x * arc, y: start.y + (point.y - start.y) * eased + across.y * arc))
        if t >= 1 { timer.invalidate() }
      }
      moving = timer
      RunLoop.main.add(timer, forMode: .common)
      return duration
    }
  }

  func press() {
    DispatchQueue.main.async { [self] in
      guard cursor.isVisible, !Overlay.still else { return }
      let grow = CABasicAnimation(keyPath: "transform.scale"); grow.fromValue = 0.3; grow.toValue = 1.15
      let fade = CABasicAnimation(keyPath: "opacity"); fade.fromValue = 1; fade.toValue = 0
      let both = CAAnimationGroup(); both.animations = [grow, fade]; both.duration = 0.42
      both.timingFunction = CAMediaTimingFunction(controlPoints: 0.32, 0.72, 0, 1)
      ripple.add(both, forKey: "press")
    }
  }

  // MARK: Used window

  /// Outlines the window in use and moves the outline and cursor along with it.
  func use(_ window: Window) {
    DispatchQueue.main.async { [self] in
      target = window
      if tip == nil && window.onScreen { put(CGPoint(x: window.frame.midX, y: window.frame.midY)); fade(cursor, in: true) }
      track()
      guard tracking == nil else { return }
      let timer = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.track() }
      tracking = timer
      RunLoop.main.add(timer, forMode: .common)
    }
  }

  private func track() {
    guard status.phase != .idle, let last = target else { tracking?.invalidate(); tracking = nil; edge.orderOut(nil); return }
    var ids: [UnsafeRawPointer?] = [UnsafeRawPointer(bitPattern: Int(last.id))]
    let list = CFArrayCreate(nil, &ids, 1, nil).flatMap { CGWindowListCreateDescriptionFromArray($0) as? [Fields] }
    guard let info = list?.first, let bounds = info[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: bounds),
          info.bool(kCGWindowIsOnscreen as String) else {
      edge.orderOut(nil)
      if status.phase == .background && cursor.isVisible { fade(cursor, in: false) }
      return
    }
    if frame.origin != last.frame.origin, !real, moving?.isValid != true, let tip {
      put(CGPoint(x: tip.x + frame.minX - last.frame.minX, y: tip.y + frame.minY - last.frame.minY))
    }
    target = Window(id: last.id, pid: last.pid, app: last.app, title: last.title, frame: frame, onScreen: true, layer: last.layer)
    if status.phase != .background { edge.orderOut(nil); return }
    if !cursor.isVisible, tip != nil { fade(cursor, in: true) }
    if edge.contentView?.layer == nil {
      let view = NSView()
      view.wantsLayer = true
      view.layer?.borderWidth = 1.5
      view.layer?.cornerRadius = 12
      view.layer?.cornerCurve = .continuous
      edge.contentView = view
      // Just above the window it belongs to, so windows in front of that one cover it too.
      edge.level = .normal
      edge.collectionBehavior = [.fullScreenAuxiliary, .ignoresCycle]
    }
    NSApp.effectiveAppearance.performAsCurrentDrawingAppearance { edge.contentView?.layer?.borderColor = Look.quiet.withAlphaComponent(0.7).cgColor }
    edge.setFrame(flipped(frame).insetBy(dx: -1.5, dy: -1.5), display: true)
    edge.order(.above, relativeTo: Int(last.id))
  }

  // MARK: Full control border

  private func border(dim: Bool?) {
    guard let dim else {
      borders.forEach { fade($0, in: false) }
      borders = []
      return
    }
    if borders.count != NSScreen.screens.count {
      borders.forEach { $0.orderOut(nil) }
      borders = NSScreen.screens.map { screen in
        let panel = Panel(clicks: false)
        let view = NSView(frame: CGRect(origin: .zero, size: screen.frame.size))
        view.wantsLayer = true
        panel.contentView = view
        panel.setFrame(screen.frame, display: false)
        let size = screen.frame.size, glow = 34.0
        let sides: [(CGRect, CGPoint, CGPoint)] = [
          (CGRect(x: 0, y: 0, width: glow, height: size.height), CGPoint(x: 0, y: 0.5), CGPoint(x: 1, y: 0.5)),
          (CGRect(x: size.width - glow, y: 0, width: glow, height: size.height), CGPoint(x: 1, y: 0.5), CGPoint(x: 0, y: 0.5)),
          (CGRect(x: 0, y: 0, width: size.width, height: glow), CGPoint(x: 0.5, y: 0), CGPoint(x: 0.5, y: 1)),
          (CGRect(x: 0, y: size.height - glow, width: size.width, height: glow), CGPoint(x: 0.5, y: 1), CGPoint(x: 0.5, y: 0)),
        ]
        for (frame, from, to) in sides {
          let side = CAGradientLayer()
          side.frame = frame; side.startPoint = from; side.endPoint = to
          side.colors = [Look.blue.withAlphaComponent(0.32).cgColor, Look.blue.withAlphaComponent(0).cgColor]
          view.layer?.addSublayer(side)
        }
        let line = CALayer()
        line.frame = view.bounds; line.borderWidth = 4; line.borderColor = Look.blue.cgColor
        view.layer?.addSublayer(line)
        return panel
      }
    }
    borders.forEach { $0.contentView?.alphaValue = dim ? 0.35 : 1; fade($0, in: true) }
  }

  // MARK: The person's input

  /// During full control the person always comes first: using the mouse or keyboard pauses the agent, and Esc stops it.
  private func listen(_ on: Bool) {
    if on && tap == nil {
      let kinds: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown, .mouseMoved, .leftMouseDragged, .scrollWheel]
      let mask = kinds.reduce(CGEventMask(0)) { $0 | (1 << CGEventMask($1.rawValue)) }
      tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: { _, type, event, _ in
        Overlay.shared.heard(type, event) ? nil : Unmanaged.passUnretained(event)
      }, userInfo: nil)
      if let tap { CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes) }
    }
    if let tap { CGEvent.tapEnable(tap: tap, enable: on) }
    if !on { resume?.cancel(); Control.shared.personActive = false }
  }

  /// Returns true for the Esc that stops the agent, which the app in front must not get too.
  private func heard(_ type: CGEventType, _ event: CGEvent) -> Bool {
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { if let tap, real { CGEvent.tapEnable(tap: tap, enable: true) }; return false }
    guard real, event.getIntegerValueField(.eventSourceUserData) != Input.tag else { return false }
    if type == .keyDown && event.getIntegerValueField(.keyboardEventKeycode) == 53 {
      DispatchQueue.main.async { self.stop() }
      return true
    }
    if type == .mouseMoved && status.phase == .full {
      // A nudge of the desk isn't the person taking over.
      if Date().timeIntervalSince(movedSince) > 0.5 { moved = 0; movedSince = Date() }
      moved += abs(event.getDoubleValueField(.mouseEventDeltaX)) + abs(event.getDoubleValueField(.mouseEventDeltaY))
      if moved < 24 { return false }
    }
    if status.phase == .full {
      Control.shared.personActive = true
      DispatchQueue.main.async { if self.status.phase == .full { self.show(.paused); self.tell("paused") } }
    }
    resume?.cancel()
    let later = DispatchWorkItem { [weak self] in self?.goOn() }
    resume = later
    DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: later)
    return false
  }

  private func goOn() {
    resume?.cancel()
    guard status.phase == .paused else { return }
    moved = 0
    Control.shared.personActive = false
    show(.full)
    tell("resumed")
  }
}
