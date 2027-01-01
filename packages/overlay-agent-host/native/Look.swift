import AppKit
import SwiftUI

/// Draws the SVG outlines the app uses, so the mark and the cursor are the same shapes everywhere.
func outline(_ data: String) -> CGPath {
  let path = CGMutablePath()
  let scanner = Scanner(string: data)
  scanner.charactersToBeSkipped = CharacterSet(charactersIn: " ,\n")
  var command: Character = "M", here = CGPoint.zero, control = CGPoint.zero
  func number() -> Double { scanner.scanDouble() ?? 0 }
  func point(_ relative: Bool) -> CGPoint {
    let x = number(), y = number()
    return relative ? CGPoint(x: here.x + x, y: here.y + y) : CGPoint(x: x, y: y)
  }
  while !scanner.isAtEnd {
    if let letter = scanner.scanCharacters(from: .letters) { command = letter.last! }
    let relative = command.isLowercase
    switch command.uppercased() {
    case "M": here = point(relative); path.move(to: here); command = relative ? "l" : "L"
    case "L": here = point(relative); path.addLine(to: here)
    case "Q": let c = point(relative), end = point(relative); path.addQuadCurve(to: end, control: c); here = end
    case "C": let a = point(relative), b = point(relative), end = point(relative); path.addCurve(to: end, control1: a, control2: b); control = b; here = end
    case "S":
      let a = CGPoint(x: 2 * here.x - control.x, y: 2 * here.y - control.y), b = point(relative), end = point(relative)
      path.addCurve(to: end, control1: a, control2: b); control = b; here = end
    default: path.closeSubpath()
    }
  }
  return path
}

enum Look {
  static let blue = NSColor(srgbRed: 0x3b / 255, green: 0x82 / 255, blue: 0xf6 / 255, alpha: 1)
  static func gray(_ value: Int) -> NSColor { NSColor(white: CGFloat(value) / 255, alpha: 1) }
  static func shade(_ light: NSColor, _ dark: NSColor) -> NSColor {
    NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light }
  }
  static let surface = shade(.white, NSColor(srgbRed: 0x27 / 255, green: 0x27 / 255, blue: 0x2a / 255, alpha: 1))
  static let raised = shade(NSColor(srgbRed: 0xf4 / 255, green: 0xf4 / 255, blue: 0xf5 / 255, alpha: 1), NSColor(srgbRed: 0x3f / 255, green: 0x3f / 255, blue: 0x46 / 255, alpha: 1))
  static let text = shade(NSColor(srgbRed: 0x18 / 255, green: 0x18 / 255, blue: 0x1b / 255, alpha: 1), NSColor(srgbRed: 0xf4 / 255, green: 0xf4 / 255, blue: 0xf5 / 255, alpha: 1))
  static let quiet = shade(NSColor(srgbRed: 0x71 / 255, green: 0x71 / 255, blue: 0x7a / 255, alpha: 1), NSColor(srgbRed: 0xa1 / 255, green: 0xa1 / 255, blue: 0xaa / 255, alpha: 1))
  static let line = shade(NSColor(white: 0, alpha: 0.1), NSColor(white: 1, alpha: 0.12))

  static let arrow = outline("M4.6 3.2c-.9-.35-1.75.5-1.4 1.4l6.1 15.9c.4 1 1.85.95 2.15-.1l1.8-6.1c.1-.35.4-.65.75-.75l6.1-1.8c1.05-.3 1.1-1.75.1-2.15Z")
  /// The mark's ring in its own 937.6 by 937.6 box, from packages/overlay-ui ApprovedBrand.tsx.
  static let ring = placed(outline("M473.0 50Q561.0 50 636.5 80.5Q712.0 111 768.5 165.5Q825.0 220 857.0 293.0Q889.0 366 889.0 451Q889.0 532 857.0 603.0Q825.0 674 768.0 727.0Q711.0 780 635.5 810.0Q560.0 840 473.0 840Q386.0 840 310.5 810.0Q235.0 780 178.0 727.0Q121.0 674 89.0 603.0Q57.0 532 57.0 451Q57.0 366 89.0 293.0Q121.0 220 177.5 165.5Q234.0 111 309.5 80.5Q385.0 50 473.0 50ZM473.0 785Q561.0 785 625.0 744.5Q689.0 704 724.0 629.5Q759.0 555 759.0 454Q759.0 347 724.0 268.5Q689.0 190 625.0 147.5Q561.0 105 473.0 105Q385.0 105 321.0 147.5Q257.0 190 222.0 268.5Q187.0 347 187.0 454Q187.0 555 222.0 629.5Q257.0 704 321.0 744.5Q385.0 785 473.0 785Z"))
  static let eyes: CGPath = {
    let path = CGMutablePath()
    for x in [347.0, 507.0] { path.addRoundedRect(in: CGRect(x: x, y: 830 - 493, width: 92, height: 176), cornerWidth: 46, cornerHeight: 46) }
    return placed(path)
  }()

  private static func placed(_ path: CGPath) -> CGPath {
    var move = CGAffineTransform(translationX: -4.2, y: 43.55).translatedBy(x: 473, y: 840).scaledBy(x: 1.05, y: 1.05).translatedBy(x: -473, y: -840)
    return path.copy(using: &move) ?? path
  }
}

private struct Outline: Shape {
  let path: CGPath
  var shift = 0.0
  var animatableData: Double { get { shift } set { shift = newValue } }
  func path(in rect: CGRect) -> Path {
    Path(path).applying(CGAffineTransform(scaleX: rect.width / 937.6, y: rect.height / 937.6)).applying(CGAffineTransform(translationX: shift * rect.width, y: 0))
  }
}

/// Overlay's mark. Its eyes look from side to side while the agent works.
struct Mark: View {
  let working: Bool
  @State private var side = 0.0
  private let clock = Timer.publish(every: 1.6, on: .main, in: .common).autoconnect()
  var body: some View {
    ZStack {
      Outline(path: Look.ring).fill(style: FillStyle(eoFill: true))
      Outline(path: Look.eyes, shift: working ? side : 0).fill()
    }
    .onReceive(clock) { _ in
      guard working, !Overlay.still else { return }
      withAnimation(.timingCurve(0.32, 0.72, 0, 1, duration: 0.42)) { side = side <= 0 ? 0.06 : -0.06 }
    }
  }
}

enum Phase: String { case idle, background, full, asking, paused, done, stopped }

final class Status: ObservableObject {
  @Published var phase = Phase.idle
  @Published var app = ""
  @Published var intent = ""
  @Published var steps: [String] = []
  @Published var result = ""
  @Published var open = false
}

private struct Choice: ButtonStyle {
  var strong = false
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 13, weight: .medium))
      .foregroundStyle(strong ? Color(nsColor: Look.surface) : Color(nsColor: Look.text))
      .padding(.horizontal, 12).frame(height: 28)
      .background(Capsule().fill(Color(nsColor: strong ? Look.text : Look.raised)))
      .opacity(configuration.isPressed ? 0.7 : 1)
      .contentShape(Capsule())
  }
}

struct Pill: View {
  @ObservedObject var status: Status
  let choose: (String) -> Void

  private var line: String {
    switch status.phase {
    case .full: return "Using your Mac"
    case .paused: return "Paused while you use your Mac"
    case .done: return status.result.isEmpty ? "Done" : status.result
    case .stopped: return "Stopped"
    default: return "Using \(status.app) in the background"
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if status.phase == .asking { ask } else { row; if status.open && !status.steps.isEmpty { list } }
    }
    .foregroundStyle(Color(nsColor: Look.text))
    .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Color(nsColor: Look.surface)))
    .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Color(nsColor: Look.line)))
    .shadow(color: .black.opacity(0.16), radius: 12, y: 5)
    .padding(24)
    .fixedSize()
  }

  private var row: some View {
    HStack(spacing: 10) {
      Mark(working: status.phase == .background || status.phase == .full).frame(width: 20, height: 20).accessibilityHidden(true)
      Text(line).font(.system(size: 13, weight: .medium)).lineLimit(1).truncationMode(.tail).frame(maxWidth: 360, alignment: .leading)
      if status.phase == .full {
        HStack(spacing: 5) {
          Text("Esc").font(.system(size: 11, weight: .medium)).padding(.horizontal, 5).frame(height: 18)
            .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Color(nsColor: Look.line)))
          Text("to stop").font(.system(size: 13))
        }.foregroundStyle(Color(nsColor: Look.quiet))
      }
      if status.phase == .background && !status.steps.isEmpty {
        Button { status.open.toggle() } label: {
          Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).rotationEffect(.degrees(status.open ? 180 : 0))
            .foregroundStyle(Color(nsColor: Look.quiet)).frame(width: 24, height: 28).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(status.open ? "Hide steps" : "Show steps")
      }
      switch status.phase {
      case .paused: Button("Continue") { choose("continue") }.buttonStyle(Choice()); Button("Stop") { choose("stop") }.buttonStyle(Choice())
      case .done, .stopped: Button("Close") { choose("close") }.buttonStyle(Choice())
      default: Button("Stop") { choose("stop") }.buttonStyle(Choice())
      }
    }
    .padding(.leading, 14).padding(.trailing, 8).frame(height: 44)
  }

  private var list: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(Array(status.steps.suffix(5).enumerated()), id: \.offset) { _, step in
        Text(step).font(.system(size: 13)).lineLimit(1).foregroundStyle(Color(nsColor: Look.quiet))
      }
    }.frame(maxWidth: 380, alignment: .leading).padding(.leading, 44).padding(.trailing, 16).padding(.bottom, 14)
  }

  private var ask: some View {
    HStack(alignment: .top, spacing: 12) {
      Mark(working: false).frame(width: 22, height: 22).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 6) {
        Text("Let Overlay use your Mac?").font(.system(size: 14, weight: .semibold))
        Text("\(status.app) only works with your pointer and keyboard. Overlay pauses when you use them.")
          .font(.system(size: 13)).foregroundStyle(Color(nsColor: Look.quiet)).fixedSize(horizontal: false, vertical: true)
        HStack(spacing: 8) {
          Spacer()
          Button("Not now") { choose("deny") }.buttonStyle(Choice())
          Button("Allow for this task") { choose("allow") }.buttonStyle(Choice(strong: true))
        }.padding(.top, 8)
      }
    }.padding(18).frame(width: 360)
  }
}
