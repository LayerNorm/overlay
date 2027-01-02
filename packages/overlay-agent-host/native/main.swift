import AppKit
import Carbon.HIToolbox

// Overlay's computer helper. The Agent Host starts it once and talks to it in JSON, one object per line: a request has
// an `id` and a `method`, and its answer has the same `id` with `result` or `error`. Lines with `event` are about what
// the person did. It ends when its input closes, so it never outlives the host.

let application = NSApplication.shared
application.setActivationPolicy(.accessory)

private let output = DispatchQueue(label: "output")
private func write(_ fields: Fields) {
  output.async {
    guard var data = try? JSONSerialization.data(withJSONObject: fields) else { return }
    data.append(0x0a)
    FileHandle.standardOutput.write(data)
  }
}

private let queue = DispatchQueue(label: "work", qos: .userInteractive)
private let work = Work(queue: queue)

private func permissions(ask: Bool) -> Fields {
  let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: ask] as CFDictionary
  return ["accessibility": AXIsProcessTrustedWithOptions(options), "screenRecording": ask ? CGRequestScreenCaptureAccess() : CGPreflightScreenCaptureAccess()]
}

private func answer(_ method: String, _ request: Fields) throws -> Fields {
  switch method {
  case "permissions": return permissions(ask: request.bool("ask"))
  case "list": return work.list()
  case "find": return try work.find(request)
  case "look": return try work.look(request)
  case "act": return try work.act(request)
  case "release": Belief.release(); return [:]
  default: throw Failure(code: "invalid_input", message: "Unknown method.")
  }
}

/// What the person sees changes at once, even while an action is running.
private func show(_ request: Fields) -> Fields {
  // The host's own Stop: whatever is running ends at its next step.
  if request.bool("stop") { Control.shared.isStopped = true }
  if request.bool("begin") { Control.shared.isStopped = false; Control.shared.personActive = false }
  if let phase = request.string("phase").flatMap(Phase.init) {
    if phase == .idle { Overlay.shared.hide() } else if !Control.shared.isStopped || phase == .stopped {
      // A paused task stays paused until the person is done.
      let kept = Overlay.shared.status.phase == .paused && phase == .full ? .paused : phase
      Overlay.shared.show(kept, app: request.string("app"), intent: request.string("intent"), step: request.string("step"), result: request.string("result"))
    }
  }
  return ["stopped": Control.shared.isStopped, "paused": Control.shared.personActive]
}

private func handle(_ line: Data) {
  guard let request = try? JSONSerialization.jsonObject(with: line) as? Fields, let id = request.int("id"), let method = request.string("method") else { return }
  if method == "show" {
    DispatchQueue.main.async { write(["id": id, "result": show(request)]) }
    return
  }
  queue.async {
    autoreleasepool {
      do { write(["id": id, "result": try answer(method, request)]) }
      catch let failure as Failure { write(["id": id, "error": ["code": failure.code, "message": failure.message, "missing": failure.missing] as Fields]) }
      catch { write(["id": id, "error": ["code": "helper_failed", "message": error.localizedDescription] as Fields]) }
    }
  }
}

Overlay.shared.tell = { write(["event": $0]) }
Keys.readLayout()
DistributedNotificationCenter.default().addObserver(forName: NSNotification.Name(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil, queue: .main) { _ in Keys.readLayout() }

signal(SIGPIPE, SIG_IGN)
Thread.detachNewThread {
  var buffer = Data()
  while true {
    let chunk = FileHandle.standardInput.availableData
    if chunk.isEmpty { break }
    buffer.append(chunk)
    while let end = buffer.firstIndex(of: 0x0a) {
      handle(buffer.subdata(in: buffer.startIndex..<end))
      buffer.removeSubrange(buffer.startIndex...end)
    }
  }
  queue.sync { Belief.release() }
  exit(0)
}
write(["event": "ready"])
application.run()
