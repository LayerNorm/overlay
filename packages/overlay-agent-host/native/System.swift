import AppKit
import ApplicationServices

/// An error the agent can act on. `code` and `message` reach the model as they are.
struct Failure: Error {
  let code: String
  let message: String
  var missing: [String] = []
}

typealias Fields = [String: Any]

extension Dictionary where Key == String, Value == Any {
  func string(_ key: String) -> String? { self[key] as? String }
  func number(_ key: String) -> Double? { (self[key] as? NSNumber)?.doubleValue }
  func int(_ key: String) -> Int? { number(key).map { Int($0) } }
  func bool(_ key: String) -> Bool { (self[key] as? NSNumber)?.boolValue ?? false }
  func strings(_ key: String) -> [String] { self[key] as? [String] ?? [] }
}

/// macOS calls with no public equivalent: pictures of covered windows, and input for one window in the background.
/// Each is looked up when it is used, so a macOS version without one loses that ability and nothing else.
enum Private {
  private static let libraries = [
    "/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight",
    "/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics",
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  ].compactMap { (path: String) in dlopen(path, RTLD_LAZY) }

  private static func find<T>(_ name: String, _ type: T.Type) -> T? {
    for library in libraries { if let symbol = dlsym(library, name) { return unsafeBitCast(symbol, to: type) } }
    return nil
  }

  static let connection = find("CGSMainConnectionID", (@convention(c) () -> Int32).self)
  static let captureWindows = find("CGSHWCaptureWindowList",
    (@convention(c) (Int32, UnsafePointer<UInt32>, Int32, UInt32) -> Unmanaged<CFArray>?).self)
  static let imageOfWindows = find("CGWindowListCreateImageFromArray",
    (@convention(c) (CGRect, CFArray, UInt32) -> Unmanaged<CGImage>?).self)
  static let processForPID = find("GetProcessForPID", (@convention(c) (Int32, UnsafeMutableRawPointer) -> Int32).self)
  static let frontProcess = find("GetFrontProcess", (@convention(c) (UnsafeMutableRawPointer) -> Int32).self)
  static let postRecord = find("SLPSPostEventRecordTo",
    (@convention(c) (UnsafeMutableRawPointer, UnsafeMutableRawPointer) -> Int32).self)
  static let setField = find("SLEventSetIntegerValueField", (@convention(c) (CGEvent, UInt32, Int64) -> Void).self)
  static let setWindowLocation = find("CGEventSetWindowLocation", (@convention(c) (CGEvent, CGPoint) -> Void).self)
  static let windowOfElement = find("_AXUIElementGetWindow",
    (@convention(c) (AXUIElement, UnsafeMutablePointer<UInt32>) -> AXError).self)
  static let elementFromToken = find("_AXUIElementCreateWithRemoteToken",
    (@convention(c) (CFData) -> Unmanaged<AXUIElement>?).self)
}

func pause(_ seconds: Double) {
  if seconds > 0 { Thread.sleep(forTimeInterval: seconds) }
}

func onMain<T>(_ work: () -> T) -> T {
  Thread.isMainThread ? work() : DispatchQueue.main.sync(execute: work)
}

/// Core Graphics measures from the top of the main display, AppKit from its bottom.
func flipped(_ rect: CGRect) -> CGRect {
  let height = CGDisplayBounds(CGMainDisplayID()).height
  return CGRect(x: rect.minX, y: height - rect.maxY, width: rect.width, height: rect.height)
}

func requireAccessibility() throws {
  guard AXIsProcessTrusted() else {
    throw Failure(code: "permission_required", message: "Overlay needs the Accessibility permission on this computer to use apps. "
      + "Ask the user to allow Overlay in System Settings → Privacy & Security → Accessibility.", missing: ["accessibility"])
  }
}

func requireScreenRecording() throws {
  guard CGPreflightScreenCaptureAccess() else {
    throw Failure(code: "permission_required", message: "Overlay needs the Screen Recording permission on this computer to see the screen. "
      + "Ask the user to allow Overlay in System Settings → Privacy & Security → Screen Recording.", missing: ["screen_recording"])
  }
}
