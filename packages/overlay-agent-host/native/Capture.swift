import AppKit
import ImageIO
import UniformTypeIdentifiers

enum Capture {
  /// Pictures are at most this wide or tall; the agent's coordinates are their pixels.
  static let longest = 1280.0
  static let largest = 520 * 1024

  /// One window without its shadow, even when others cover it or it is on another desktop.
  static func window(_ id: CGWindowID) -> CGImage? {
    guard let connection = Private.connection, let capture = Private.captureWindows else { return nil }
    var number = id
    let images = capture(connection(), &number, 1, (1 << 11) | (1 << 8) | (1 << 19))?.takeRetainedValue() as? [CGImage]
    return images?.first
  }

  static func displays() -> [CGDirectDisplayID] {
    var ids = [CGDirectDisplayID](repeating: 0, count: 16)
    var count: UInt32 = 0
    CGGetActiveDisplayList(16, &ids, &count)
    let main = CGMainDisplayID()
    return ids.prefix(Int(count)).sorted { a, _ in a == main }
  }

  /// A whole display as the person sees it, without Overlay's own cursor, pill and border.
  static func display(_ id: CGDirectDisplayID) -> CGImage? {
    guard let capture = Private.imageOfWindows else { return nil }
    let own = Int(ProcessInfo.processInfo.processIdentifier)
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [Fields] ?? []
    var numbers = list.filter { $0.int(kCGWindowOwnerPID as String) != own }
      .compactMap { $0.int(kCGWindowNumber as String) }.map { UnsafeRawPointer(bitPattern: $0) }
    guard let array = CFArrayCreate(nil, &numbers, numbers.count, nil) else { return nil }
    return capture(CGDisplayBounds(id), array, 0)?.takeRetainedValue()
  }

  private static func drawn(_ image: CGImage, _ width: Int, _ height: Int, gray: Bool = false) -> CGContext? {
    let context = gray
      ? CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                  space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
      : CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    context?.interpolationQuality = gray ? .medium : .high
    context?.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return context
  }

  /// Scaled down and compressed until it is small enough to send. A small window is never enlarged.
  static func jpeg(_ image: CGImage) -> Fields? {
    let scale = min(1, longest / Double(max(image.width, image.height)))
    let width = max(1, Int((Double(image.width) * scale).rounded())), height = max(1, Int((Double(image.height) * scale).rounded()))
    guard let small = drawn(image, width, height)?.makeImage() else { return nil }
    for quality in [0.7, 0.5, 0.3, 0.15] {
      let data = NSMutableData()
      guard let target = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
      CGImageDestinationAddImage(target, small, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
      guard CGImageDestinationFinalize(target) else { return nil }
      if data.length <= largest {
        return ["width": width, "height": height, "imageBase64": (data as Data).base64EncodedString(), "mediaType": "image/jpeg"]
      }
    }
    return nil
  }

  /// A small gray copy, only for telling whether something on it changed.
  static func print(_ image: CGImage) -> [UInt8]? {
    let width = 240, height = max(1, 240 * image.height / max(1, image.width))
    guard let context = drawn(image, width, min(height, 480), gray: true), let data = context.data else { return nil }
    return Array(UnsafeBufferPointer(start: data.assumingMemoryBound(to: UInt8.self), count: context.bytesPerRow * context.height))
  }

  /// How many spots differ. A blinking text caret is one or two.
  static func difference(_ a: [UInt8]?, _ b: [UInt8]?) -> Int {
    guard let a, let b else { return 0 }
    if a.count != b.count { return Int.max }
    var changed = 0
    for index in a.indices where abs(Int(a[index]) - Int(b[index])) > 10 { changed += 1 }
    return changed
  }
}
