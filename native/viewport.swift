import AppKit
import Darwin
import Foundation

struct ViewportCommand: Codable {
    let action: String // "show" | "move" | "status" | "close"
    let path: String?
    let title: String?
    let place: String?
    let size: String?
    let rect: String?
    let margin: Double?
    let float: Bool?
    let screen: Int?
    let opacity: Double?
}

struct ViewportResponse: Codable {
    let ok: Bool
    let error: String?
    let open: Bool?
    let path: String?
    let screen: Int?
    let x: Int?
    let y: Int?
    let width: Int?
    let height: Int?
    let rect: String?
    let float: Bool?
    let opacity: Double?
    let pid: Int32?
}

final class NonActivatingPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

final class ViewportController: NSObject, NSWindowDelegate {
    private var panel: NonActivatingPanel?
    private var imageView: NSImageView?
    private var currentPath: String?
    private var isFloating: Bool = true
    private var currentOpacity: Double = 1.0
    private var currentScreenIndex: Int = 0
    private let socketPath: String

    init(socketPath: String) {
        self.socketPath = socketPath
        super.init()
    }

    private func ensurePanel() -> NonActivatingPanel {
        if let existing = panel {
            return existing
        }
        let initialRect = NSRect(x: 100, y: 100, width: 420, height: 320)
        let style: NSWindow.StyleMask = [.titled, .closable, .resizable, .nonactivatingPanel]
        let p = NonActivatingPanel(
            contentRect: initialRect,
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        p.delegate = self
        p.isFloatingPanel = true
        p.hidesOnDeactivate = false
        p.isReleasedWhenClosed = false
        p.level = .floating
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        p.titlebarAppearsTransparent = false
        p.appearance = NSAppearance(named: .darkAqua)
        p.backgroundColor = NSColor(calibratedWhite: 0.08, alpha: 1.0)
        p.minSize = NSSize(width: 160, height: 120)
        p.title = "media"

        let container = NSView(frame: p.contentLayoutRect)
        container.autoresizingMask = [.width, .height]
        container.wantsLayer = true
        container.layer?.backgroundColor = NSColor(calibratedWhite: 0.08, alpha: 1.0).cgColor

        let iv = NSImageView(frame: container.bounds)
        iv.autoresizingMask = [.width, .height]
        iv.imageScaling = .scaleProportionallyUpOrDown
        iv.imageAlignment = .alignCenter
        iv.animates = true
        container.addSubview(iv)

        p.contentView = container
        self.panel = p
        self.imageView = iv
        return p
    }

    private func targetScreen(index: Int?) -> (NSScreen, Int) {
        let screens = NSScreen.screens
        if let idx = index, idx >= 0, idx < screens.count {
            return (screens[idx], idx)
        }
        if let main = NSScreen.main, let idx = screens.firstIndex(of: main) {
            return (main, idx)
        }
        return (screens[0], 0)
    }

    private func parseDim(_ raw: String, total: CGFloat) -> CGFloat? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.hasSuffix("%") {
            guard let pct = Double(s.dropLast()) else { return nil }
            return CGFloat(pct / 100.0) * total
        }
        guard let px = Double(s) else { return nil }
        return CGFloat(px)
    }

    private func normalizePlace(_ raw: String?) -> String {
        switch (raw ?? "top-right").lowercased().trimmingCharacters(in: .whitespacesAndNewlines) {
        case "tl", "top-left", "topleft": return "top-left"
        case "tr", "top-right", "topright": return "top-right"
        case "bl", "bottom-left", "bottomleft": return "bottom-left"
        case "br", "bottom-right", "bottomright": return "bottom-right"
        case "lh", "left", "left-half", "lefthalf": return "left-half"
        case "rh", "right", "right-half", "righthalf": return "right-half"
        case "th", "top", "top-half", "tophalf": return "top-half"
        case "bh", "bottom", "bottom-half", "bottomhalf": return "bottom-half"
        case "c", "center", "middle": return "center"
        default: return "top-right"
        }
    }

    private func parseRect(_ raw: String, vf: NSRect) -> NSRect? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        // Format 1: x,y,w,h (each can be px or %)
        if trimmed.contains(",") {
            let parts = trimmed.split(separator: ",").map(String.init)
            guard parts.count == 4,
                  let x = parseDim(parts[0], total: vf.width),
                  let y = parseDim(parts[1], total: vf.height),
                  let w = parseDim(parts[2], total: vf.width),
                  let h = parseDim(parts[3], total: vf.height) else {
                return nil
            }
            let clampedW = max(160, w)
            let clampedH = max(120, h)
            return NSRect(
                x: vf.minX + x,
                y: vf.maxY - y - clampedH,
                width: clampedW,
                height: clampedH
            )
        }
        // Format 2: WxH+X+Y (X11-style)
        let pattern = #"^(\d+%?)x(\d+%?)\+(-?\d+%?)\+(-?\d+%?)$"#
        if let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
           let match = regex.firstMatch(in: trimmed, range: NSRange(trimmed.startIndex..., in: trimmed)) {
            func grp(_ i: Int) -> String {
                let r = Range(match.range(at: i), in: trimmed)!
                return String(trimmed[r])
            }
            if let w = parseDim(grp(1), total: vf.width),
               let h = parseDim(grp(2), total: vf.height),
               let x = parseDim(grp(3), total: vf.width),
               let y = parseDim(grp(4), total: vf.height) {
                let clampedW = max(160, w)
                let clampedH = max(120, h)
                return NSRect(
                    x: vf.minX + x,
                    y: vf.maxY - y - clampedH,
                    width: clampedW,
                    height: clampedH
                )
            }
        }
        return nil
    }

    private func resolveFrame(cmd: ViewportCommand) -> (NSRect, Int) {
        let (screen, screenIdx) = targetScreen(index: cmd.screen)
        let vf = screen.visibleFrame

        if let rectStr = cmd.rect, !rectStr.isEmpty, let parsed = parseRect(rectStr, vf: vf) {
            return (parsed, screenIdx)
        }

        let place = normalizePlace(cmd.place)
        let margin = CGFloat(cmd.margin ?? 16.0)

        var w: CGFloat
        var h: CGFloat

        if let sizeStr = cmd.size, !sizeStr.isEmpty, sizeStr.lowercased() != "auto" {
            let lower = sizeStr.lowercased()
            if lower.contains("x") {
                let parts = lower.split(separator: "x", maxSplits: 1).map(String.init)
                w = parseDim(parts[0], total: vf.width) ?? (vf.width * 0.30)
                h = parseDim(parts[1], total: vf.height) ?? (vf.height * 0.36)
            } else if lower.hasSuffix("%") {
                w = parseDim(lower, total: vf.width) ?? (vf.width * 0.30)
                h = parseDim(lower, total: vf.height) ?? (vf.height * 0.36)
            } else {
                let px = parseDim(lower, total: vf.width) ?? 420
                w = px
                h = round(px * 0.75)
            }
        } else {
            switch place {
            case "left-half", "right-half":
                w = floor((vf.width - margin * 3) / 2)
                h = floor(vf.height - margin * 2)
            case "top-half", "bottom-half":
                w = floor(vf.width - margin * 2)
                h = floor((vf.height - margin * 3) / 2)
            default:
                w = floor(vf.width * 0.30)
                h = floor(vf.height * 0.36)
            }
        }

        w = max(160, min(w, vf.width))
        h = max(120, min(h, vf.height))

        let x: CGFloat
        let y: CGFloat
        switch place {
        case "top-left":
            x = vf.minX + margin
            y = vf.maxY - margin - h
        case "top-right":
            x = vf.maxX - margin - w
            y = vf.maxY - margin - h
        case "bottom-left":
            x = vf.minX + margin
            y = vf.minY + margin
        case "bottom-right":
            x = vf.maxX - margin - w
            y = vf.minY + margin
        case "left-half":
            x = vf.minX + margin
            y = vf.minY + floor((vf.height - h) / 2)
        case "right-half":
            x = vf.maxX - margin - w
            y = vf.minY + floor((vf.height - h) / 2)
        case "top-half":
            x = vf.minX + floor((vf.width - w) / 2)
            y = vf.maxY - margin - h
        case "bottom-half":
            x = vf.minX + floor((vf.width - w) / 2)
            y = vf.minY + margin
        case "center":
            x = vf.minX + floor((vf.width - w) / 2)
            y = vf.minY + floor((vf.height - h) / 2)
        default:
            x = vf.maxX - margin - w
            y = vf.maxY - margin - h
        }

        return (NSRect(x: round(x), y: round(y), width: round(w), height: round(h)), screenIdx)
    }

    private func buildStatusResponse() -> ViewportResponse {
        guard let p = panel else {
            return ViewportResponse(
                ok: true, error: nil, open: false, path: nil,
                screen: nil, x: nil, y: nil, width: nil, height: nil,
                rect: nil, float: isFloating, opacity: currentOpacity, pid: getpid()
            )
        }
        let screens = NSScreen.screens
        let winScreen = p.screen ?? screens.first
        let screenIdx = winScreen.flatMap { screens.firstIndex(of: $0) } ?? currentScreenIndex
        let vf = (winScreen ?? screens[0]).visibleFrame
        let f = p.frame
        let topLeftX = Int(round(f.minX - vf.minX))
        let topLeftY = Int(round(vf.maxY - f.maxY))
        let w = Int(round(f.width))
        let h = Int(round(f.height))
        return ViewportResponse(
            ok: true,
            error: nil,
            open: p.isVisible,
            path: currentPath,
            screen: screenIdx,
            x: topLeftX,
            y: topLeftY,
            width: w,
            height: h,
            rect: "\(topLeftX),\(topLeftY),\(w),\(h)",
            float: isFloating,
            opacity: currentOpacity,
            pid: getpid()
        )
    }

    func handle(_ cmd: ViewportCommand) -> ViewportResponse {
        switch cmd.action {
        case "close":
            panel?.close()
            cleanupAndExit()
            return ViewportResponse(
                ok: true, error: nil, open: false, path: nil,
                screen: nil, x: nil, y: nil, width: nil, height: nil,
                rect: nil, float: nil, opacity: nil, pid: getpid()
            )

        case "status":
            return buildStatusResponse()

        case "move":
            guard let p = panel else {
                return ViewportResponse(
                    ok: false, error: "Viewport is not open", open: false, path: nil,
                    screen: nil, x: nil, y: nil, width: nil, height: nil,
                    rect: nil, float: nil, opacity: nil, pid: getpid()
                )
            }
            if let f = cmd.float {
                isFloating = f
                p.level = f ? .floating : .normal
            }
            if let op = cmd.opacity {
                currentOpacity = max(0.1, min(1.0, op))
                p.alphaValue = CGFloat(currentOpacity)
            }
            if cmd.rect != nil || cmd.place != nil || cmd.size != nil || cmd.margin != nil || cmd.screen != nil {
                let (frame, screenIdx) = resolveFrame(cmd: cmd)
                currentScreenIndex = screenIdx
                p.setFrame(frame, display: true, animate: true)
            }
            p.orderFrontRegardless()
            return buildStatusResponse()

        case "show":
            guard let filePath = cmd.path, !filePath.isEmpty else {
                return ViewportResponse(
                    ok: false, error: "Missing image path", open: panel?.isVisible, path: currentPath,
                    screen: nil, x: nil, y: nil, width: nil, height: nil,
                    rect: nil, float: nil, opacity: nil, pid: getpid()
                )
            }
            guard let image = NSImage(contentsOfFile: filePath) else {
                return ViewportResponse(
                    ok: false, error: "Failed to load image: \(filePath)", open: panel?.isVisible, path: currentPath,
                    screen: nil, x: nil, y: nil, width: nil, height: nil,
                    rect: nil, float: nil, opacity: nil, pid: getpid()
                )
            }
            let p = ensurePanel()
            imageView?.image = image
            currentPath = filePath

            if let title = cmd.title, !title.isEmpty {
                p.title = title
            } else {
                p.title = URL(fileURLWithPath: filePath).lastPathComponent
            }

            if let f = cmd.float {
                isFloating = f
            }
            p.level = isFloating ? .floating : .normal

            if let op = cmd.opacity {
                currentOpacity = max(0.1, min(1.0, op))
            }
            p.alphaValue = CGFloat(currentOpacity)

            let (frame, screenIdx) = resolveFrame(cmd: cmd)
            currentScreenIndex = screenIdx
            p.setFrame(frame, display: true, animate: false)
            p.orderFrontRegardless()
            return buildStatusResponse()

        default:
            return ViewportResponse(
                ok: false, error: "Unknown action: \(cmd.action)", open: panel?.isVisible, path: currentPath,
                screen: nil, x: nil, y: nil, width: nil, height: nil,
                rect: nil, float: nil, opacity: nil, pid: getpid()
            )
        }
    }

    func windowWillClose(_ notification: Notification) {
        cleanupAndExit()
    }

    func cleanupAndExit() {
        unlink(socketPath)
        DispatchQueue.main.async {
            NSApp.terminate(nil)
        }
    }
}

final class SocketServer {
    private let socketPath: String
    private let controller: ViewportController
    private var serverFd: Int32 = -1
    private let queue = DispatchQueue(label: "media.viewport.socket", qos: .userInitiated)

    init(socketPath: String, controller: ViewportController) {
        self.socketPath = socketPath
        self.controller = controller
    }

    func start() throws {
        unlink(socketPath)
        let dir = (socketPath as NSString).deletingLastPathComponent
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)

        serverFd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard serverFd >= 0 else {
            throw NSError(domain: "ViewportSocket", code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "socket() failed"])
        }

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let pathBytes = socketPath.utf8CString
        let maxLen = MemoryLayout.size(ofValue: addr.sun_path)
        guard pathBytes.count <= maxLen else {
            throw NSError(domain: "ViewportSocket", code: 1, userInfo: [NSLocalizedDescriptionKey: "Socket path too long"])
        }
        withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
            ptr.withMemoryRebound(to: CChar.self, capacity: maxLen) { dst in
                for i in 0..<pathBytes.count {
                    dst[i] = pathBytes[i]
                }
            }
        }

        let bindRes = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                Darwin.bind(serverFd, sockPtr, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard bindRes == 0 else {
            Darwin.close(serverFd)
            throw NSError(domain: "ViewportSocket", code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "bind() failed"])
        }

        guard Darwin.listen(serverFd, 16) == 0 else {
            Darwin.close(serverFd)
            throw NSError(domain: "ViewportSocket", code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "listen() failed"])
        }

        queue.async { [weak self] in
            self?.acceptLoop()
        }
    }

    private func acceptLoop() {
        while true {
            let clientFd = Darwin.accept(serverFd, nil, nil)
            if clientFd < 0 {
                if errno == EINTR { continue }
                break
            }
            handleClient(clientFd)
        }
    }

    private func handleClient(_ fd: Int32) {
        defer { Darwin.close(fd) }
        var data = Data()
        var buf = [UInt8](repeating: 0, count: 4096)
        while true {
            let n = Darwin.read(fd, &buf, buf.count)
            if n <= 0 { break }
            data.append(buf, count: n)
            if buf[0..<n].contains(UInt8(ascii: "\n")) {
                break
            }
        }

        let decoder = JSONDecoder()
        let encoder = JSONEncoder()
        var response: ViewportResponse
        if let cmd = try? decoder.decode(ViewportCommand.self, from: data) {
            response = DispatchQueue.main.sync {
                controller.handle(cmd)
            }
        } else {
            response = ViewportResponse(
                ok: false, error: "Invalid JSON command", open: nil, path: nil,
                screen: nil, x: nil, y: nil, width: nil, height: nil,
                rect: nil, float: nil, opacity: nil, pid: getpid()
            )
        }

        if var out = try? encoder.encode(response) {
            out.append(UInt8(ascii: "\n"))
            out.withUnsafeBytes { rawBuf in
                if let base = rawBuf.baseAddress {
                    _ = Darwin.write(fd, base, out.count)
                }
            }
        }
    }
}

// --- Entrypoint ---
var socketPath = NSHomeDirectory() + "/.cache/media-cli/viewport.sock"
var initJson: String? = nil

var i = 1
while i < CommandLine.arguments.count {
    let arg = CommandLine.arguments[i]
    if arg == "--socket", i + 1 < CommandLine.arguments.count {
        socketPath = CommandLine.arguments[i + 1]
        i += 2
    } else if arg == "--init-json", i + 1 < CommandLine.arguments.count {
        initJson = CommandLine.arguments[i + 1]
        i += 2
    } else {
        i += 1
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

let controller = ViewportController(socketPath: socketPath)
let server = SocketServer(socketPath: socketPath, controller: controller)

// Clean up socket on SIGTERM / SIGINT
signal(SIGTERM, SIG_IGN)
signal(SIGINT, SIG_IGN)
let termSrc = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termSrc.setEventHandler { controller.cleanupAndExit() }
termSrc.resume()
let intSrc = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
intSrc.setEventHandler { controller.cleanupAndExit() }
intSrc.resume()

do {
    try server.start()
} catch {
    fputs("media-viewport: \(error.localizedDescription)\n", stderr)
    exit(1)
}

if let raw = initJson, let data = raw.data(using: .utf8),
   let cmd = try? JSONDecoder().decode(ViewportCommand.self, from: data) {
    let res = controller.handle(cmd)
    if !res.ok {
        fputs("media-viewport: \(res.error ?? "failed")\n", stderr)
        unlink(socketPath)
        exit(1)
    }
}

app.run()
