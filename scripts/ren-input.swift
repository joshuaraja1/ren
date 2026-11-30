import AppKit
import ApplicationServices
import Foundation

guard CommandLine.arguments.count == 2,
      let data = CommandLine.arguments[1].data(using: .utf8),
      let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let action = value["action"] as? String else {
    fputs("Invalid screen action.\n", stderr)
    exit(2)
}
struct VisibleApp {
    let bundle: String
    let pid: pid_t
    let name: String
}
let displayFrame: CGRect? = {
    guard let bounds = value["screenBounds"] as? [String: Any],
          let x = bounds["x"] as? NSNumber, let y = bounds["y"] as? NSNumber,
          let width = bounds["width"] as? NSNumber, let height = bounds["height"] as? NSNumber,
          width.doubleValue > 0, height.doubleValue > 0 else { return nil }
    return CGRect(x: x.doubleValue, y: y.doubleValue, width: width.doubleValue, height: height.doubleValue)
}()
if action == "privacy-inventory" {
    guard let displayFrame,
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        fputs("Could not inspect visible windows.\n", stderr)
        exit(3)
    }
    var visible: [[String: String]] = []
    var seen: Set<String> = []
    for window in windows {
        guard let layer = window[kCGWindowLayer as String] as? Int, layer >= 0,
              let rawBounds = window[kCGWindowBounds as String] as? [String: Any],
              let x = rawBounds["X"] as? NSNumber, let y = rawBounds["Y"] as? NSNumber,
              let width = rawBounds["Width"] as? NSNumber, let height = rawBounds["Height"] as? NSNumber,
              width.doubleValue > 0, height.doubleValue > 0,
              let number = window[kCGWindowOwnerPID as String] as? NSNumber else { continue }
        let frame = CGRect(x: x.doubleValue, y: y.doubleValue, width: width.doubleValue, height: height.doubleValue)
        if frame.intersection(displayFrame).isNull { continue }
        let pid = pid_t(number.intValue)
        let app = NSRunningApplication(processIdentifier: pid)
        let bundle = app?.bundleIdentifier ?? ""
        if bundle == "ai.ren.teacher" { continue }
        let name = app?.localizedName ?? (window[kCGWindowOwnerName as String] as? String ?? "Unknown")
        if bundle.isEmpty && name == "Window Server" { continue }
        let key = "\(pid):\(bundle)"
        if seen.insert(key).inserted { visible.append(["bundle": bundle, "name": name]) }
    }
    guard let json = try? JSONSerialization.data(withJSONObject: visible),
          let text = String(data: json, encoding: .utf8) else { exit(3) }
    print("REN_PRIVACY_INVENTORY:\(text)")
    exit(0)
}
func visibleApps() -> [VisibleApp] {
    let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var apps: [VisibleApp] = []
    var seen: Set<String> = []
    for window in windows {
        guard let layer = window[kCGWindowLayer as String] as? Int, layer == 0,
              let rawBounds = window[kCGWindowBounds as String] as? [String: Any],
              let width = rawBounds["Width"] as? NSNumber, width.doubleValue >= 200,
              let height = rawBounds["Height"] as? NSNumber, height.doubleValue >= 200,
              let owner = window[kCGWindowOwnerName as String] as? String,
              owner != "Ren", owner != "ChatGPT Computer Use Software Cursor",
              !(window[kCGWindowName as String] as? String ?? "").contains("Computer Use"),
              let number = window[kCGWindowOwnerPID as String] as? NSNumber else { continue }
        if let displayFrame {
            guard let x = rawBounds["X"] as? NSNumber, let y = rawBounds["Y"] as? NSNumber else { continue }
            let overlap = CGRect(x: x.doubleValue, y: y.doubleValue, width: width.doubleValue, height: height.doubleValue).intersection(displayFrame)
            if overlap.isNull || overlap.width < 80 || overlap.height < 80 { continue }
        }
        let pid = pid_t(number.intValue)
        guard let app = NSRunningApplication(processIdentifier: pid), let bundle = app.bundleIdentifier,
              !seen.contains(bundle) else { continue }
        seen.insert(bundle)
        apps.append(VisibleApp(bundle: bundle, pid: pid, name: app.localizedName ?? owner))
    }
    return apps
}
let apps = visibleApps()
if action == "identity" {
    let visible = apps.map { ["bundle": $0.bundle, "name": $0.name] }
    let running = NSWorkspace.shared.runningApplications.compactMap { app -> [String: String]? in
        guard let bundle = app.bundleIdentifier, let name = app.localizedName else { return nil }
        return ["bundle": bundle, "name": name]
    }
    // Inventory only application bundles in the usual local install locations.
    // The caller chooses a named bundle; no path or app list is sent to the model.
    var installed: [[String: String]] = []
    var seenBundles: Set<String> = []
    let roots = ["/Applications", NSHomeDirectory() + "/Applications", "/System/Applications"]
    for rootPath in roots {
        let root = URL(fileURLWithPath: rootPath, isDirectory: true)
        guard let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { continue }
        for case let url as URL in enumerator {
            if url.pathComponents.count - root.pathComponents.count > 3 {
                enumerator.skipDescendants()
                continue
            }
            guard url.pathExtension.lowercased() == "app" else { continue }
            enumerator.skipDescendants()
            guard let appBundle = Bundle(url: url), let bundle = appBundle.bundleIdentifier,
                  !bundle.isEmpty, seenBundles.insert(bundle).inserted else { continue }
            let name = (appBundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
                ?? (appBundle.object(forInfoDictionaryKey: "CFBundleName") as? String)
                ?? url.deletingPathExtension().lastPathComponent
            installed.append(["bundle": bundle, "name": name])
        }
    }
    guard let json = try? JSONSerialization.data(withJSONObject: ["visible": visible, "running": running, "installed": installed]),
          let text = String(data: json, encoding: .utf8) else { exit(2) }
    print("REN_APP_INVENTORY:\(text)")
    exit(0)
}
// Native launch follows OpenClicky's MacActions NSWorkspace workflow.
if action == "launch-app" {
    guard let bundle = value["expectedBundle"] as? String,
          let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) else { exit(14) }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = true
    var opened = false
    var finished = false
    NSWorkspace.shared.openApplication(at: url, configuration: configuration) { app, error in
        opened = error == nil && app?.bundleIdentifier == bundle && app?.isTerminated == false
        finished = true
    }
    let deadline = Date().addingTimeInterval(5)
    while !finished && Date() < deadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.05))
    }
    guard opened else { exit(14) }
    print("REN_INPUT_OK")
    exit(0)
}
guard let expectedBundle = value["expectedBundle"] as? String,
      !["ai.ren.teacher", "com.openai.codex", "com.apple.Terminal", "com.googlecode.iterm2", "dev.warp.Warp-Stable", "org.alacritty", "com.apple.systempreferences"].contains(expectedBundle) else {
    fputs("The active app changed or cannot be operated safely.\n", stderr)
    exit(14)
}
if action == "quit" {
    guard let target = NSRunningApplication.runningApplications(withBundleIdentifier: expectedBundle).first else {
        fputs("The active app changed or cannot be operated safely.\n", stderr)
        exit(14)
    }
    guard target.terminate() else {
        fputs("REN_QUIT_NEEDS_ATTENTION\n", stderr)
        exit(14)
    }
    for _ in 0..<50 {
        if target.isTerminated { print("REN_INPUT_OK"); exit(0) }
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
    }
    if target.isTerminated { print("REN_INPUT_OK"); exit(0) }
    // A document with unsaved changes may leave a confirmation dialog open.
    // Never force-quit, and never report closure until the process has exited.
    fputs("REN_QUIT_NEEDS_ATTENTION\n", stderr)
    exit(14)
}

guard AXIsProcessTrusted() else {
    fputs("Ren needs macOS Accessibility permission to operate other apps.\n", stderr)
    exit(13)
}
if action == "activate" {
    var target = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == expectedBundle })
    if target == nil {
        guard let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: expectedBundle) else {
            fputs("REN_TARGET_ACTIVATION_DENIED\n", stderr)
            exit(14)
        }
        var launchFinished = false
        var launchError: Error?
        NSWorkspace.shared.openApplication(at: appURL, configuration: NSWorkspace.OpenConfiguration()) { app, error in
            target = app
            launchError = error
            launchFinished = true
        }
        for _ in 0..<50 {
            if launchFinished { break }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        if !launchFinished || launchError != nil {
            fputs("REN_TARGET_ACTIVATION_DENIED\n", stderr)
            exit(14)
        }
        if target == nil { target = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == expectedBundle }) }
    }
    func targetIsReady() -> Bool {
        NSWorkspace.shared.frontmostApplication?.bundleIdentifier == expectedBundle &&
        visibleApps().first?.bundle == expectedBundle
    }
    func waitForTarget() -> Bool {
        for _ in 0..<50 {
            if targetIsReady() { return true }
            // NSWorkspace updates its frontmost-app state through the run loop.
            // Sleeping this short-lived helper can leave that state stale even
            // after the target app has visibly taken focus.
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        return targetIsReady()
    }
    if targetIsReady() {
        print("REN_INPUT_OK")
        exit(0)
    }
    if NSWorkspace.shared.frontmostApplication?.bundleIdentifier != expectedBundle {
        // Do not raise every window: doing so can replace the tab or document
        // that was in view when Ren captured the screen.
        _ = target?.activate(options: [])
    }
    if waitForTarget() {
        print("REN_INPUT_OK")
        exit(0)
    }
    if NSWorkspace.shared.frontmostApplication?.bundleIdentifier != expectedBundle {
        fputs("REN_TARGET_FOCUS_LOST\n", stderr)
    } else {
        fputs("REN_TARGET_NOT_ON_DISPLAY\n", stderr)
    }
    exit(14)
}
guard apps.first?.bundle == expectedBundle,
      NSWorkspace.shared.frontmostApplication?.bundleIdentifier == expectedBundle else {
    fputs("The active app changed or cannot be operated safely.\n", stderr)
    exit(14)
}

func location(_ raw: Any?) -> CGPoint? {
    guard let point = raw as? [String: Any],
          let x = point["x"] as? Double,
          let y = point["y"] as? Double,
          x.isFinite, y.isFinite else { return nil }
    return CGPoint(x: x, y: y)
}

func mouse(_ kind: CGEventType, at point: CGPoint) {
    CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
}

func key(_ code: CGKeyCode, flags: CGEventFlags = []) {
    let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true)
    let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)
    down?.flags = flags
    up?.flags = flags
    down?.post(tap: .cghidEventTap)
    up?.post(tap: .cghidEventTap)
}

switch action {
case "click":
    guard let point = location(value["at"]) else { exit(2) }
    mouse(.mouseMoved, at: point)
    usleep(60_000)
    mouse(.leftMouseDown, at: point)
    usleep(70_000)
    mouse(.leftMouseUp, at: point)
case "drag":
    guard let start = location(value["from"]), let end = location(value["to"]) else { exit(2) }
    mouse(.mouseMoved, at: start)
    usleep(80_000)
    mouse(.leftMouseDown, at: start)
    for index in 1...16 {
        let fraction = CGFloat(index) / 16.0
        let current = CGPoint(x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction)
        mouse(.leftMouseDragged, at: current)
        usleep(22_000)
    }
    mouse(.leftMouseUp, at: end)
case "scroll":
    guard let point = location(value["at"]), let lines = value["lines"] as? Int, (-8...8).contains(lines), lines != 0 else { exit(2) }
    mouse(.mouseMoved, at: point)
    CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: Int32(lines), wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
case "type":
    guard let text = value["text"] as? String, !text.isEmpty, text.utf16.count <= 1000 else { exit(2) }
    func postText(_ units: [UInt16]) {
        units.withUnsafeBufferPointer { buffer in
            guard let pointer = buffer.baseAddress else { return }
            let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true)
            let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
            down?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: pointer)
            up?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: pointer)
            down?.post(tap: .cghidEventTap)
            up?.post(tap: .cghidEventTap)
            usleep(8_000)
        }
    }
    var batch: [UInt16] = []
    for scalar in text.unicodeScalars {
        let encoded = Array(String(scalar).utf16)
        if batch.count + encoded.count > 20 {
            postText(batch)
            batch.removeAll(keepingCapacity: true)
        }
        batch.append(contentsOf: encoded)
    }
    if !batch.isEmpty { postText(batch) }
case "key":
    guard let name = value["key"] as? String else { exit(2) }
    let keys: [String: CGKeyCode] = ["Return": 36, "Tab": 48, "Escape": 53, "Backspace": 51, "Up": 126, "Down": 125, "Left": 123, "Right": 124, "Cmd+A": 0, "Cmd+S": 1, "Cmd+Z": 6]
    guard let code = keys[name] else { exit(2) }
    key(code, flags: name.hasPrefix("Cmd+") ? .maskCommand : [])
default:
    exit(2)
}
print("REN_INPUT_OK")
