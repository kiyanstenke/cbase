import AVFoundation
import CoreMedia
import SwiftUI
import UIKit

// ── The streamed browser's picture and its input ────────────────────────────
//
// The server shows the whole browser window (Chrome's own tabs, address bar, menus) as H.264 at 30 fps. The window is set to the
// size of this view in points (`size` message), so one point here is one CSS pixel there: the picture is drawn 1:1 and a touch is
// sent at the point where it landed. Only when the server clamps the window (320×240 … 2560×1600) or another viewer won the size
// does the picture get fitted into the view — the mapping divides that factor out again.

/// Decodes the access units of the stream into an `AVSampleBufferDisplayLayer`. The parsing is in `BrowserVideoFrame.swift`.
@MainActor
final class BrowserVideoRenderer {
    let layer = AVSampleBufferDisplayLayer()
    /// The decoder lost its chain (failure, a delta without a key frame before it): the stream must send a key frame.
    var onNeedKeyFrame: (() -> Void)?

    private var format: CMVideoFormatDescription?
    private var parameterSets: (sps: Data, pps: Data)?
    /// Deltas are dropped until the next key frame.
    private var waitingForKey = true
    /// When the last key frame was asked for — asked again after two seconds, in case that request or its answer was lost.
    private var askedAt: Date?
    private var frameIndex: Int64 = 0

    init() {
        layer.videoGravity = .resize
        layer.backgroundColor = UIColor.clear.cgColor
    }

    /// A new connection: nothing that came before is a valid reference.
    func reset() {
        layer.sampleBufferRenderer.flush(removingDisplayedImage: false, completionHandler: nil)
        waitingForKey = true
        askedAt = nil
    }

    func clear() {
        layer.sampleBufferRenderer.flush(removingDisplayedImage: true, completionHandler: nil)
        format = nil
        parameterSets = nil
        waitingForKey = true
        askedAt = nil
    }

    func render(_ frame: BrowserVideoFrame) {
        let renderer = layer.sampleBufferRenderer
        // A failed decoder (or one the system interrupted while the app was in the background) only resumes after a flush and
        // then needs a key frame.
        if renderer.status == .failed || renderer.requiresFlushToResumeDecoding {
            renderer.flush()
            lostChain()
        }
        let units = H264AnnexB.nalUnits(frame.accessUnit)
        if frame.isKeyFrame {
            if let sets = H264AnnexB.parameterSets(units), sets.sps != parameterSets?.sps || sets.pps != parameterSets?.pps || format == nil {
                format = Self.formatDescription(sps: sets.sps, pps: sets.pps)
                parameterSets = format == nil ? nil : sets
            }
            if format != nil {
                waitingForKey = false
                askedAt = nil
            }
        }
        guard !waitingForKey, let format else {
            lostChain()
            return
        }
        guard let sample = Self.sampleBuffer(H264AnnexB.avcc(units), format: format, index: frameIndex, sync: frame.isKeyFrame) else {
            lostChain()
            return
        }
        frameIndex += 1
        renderer.enqueue(sample)
    }

    private func lostChain() {
        waitingForKey = true
        if let askedAt, Date().timeIntervalSince(askedAt) < 2 { return }
        askedAt = Date()
        onNeedKeyFrame?()
    }

    private static func formatDescription(sps: Data, pps: Data) -> CMVideoFormatDescription? {
        var description: CMVideoFormatDescription?
        let status = sps.withUnsafeBytes { (spsBytes: UnsafeRawBufferPointer) -> OSStatus in
            pps.withUnsafeBytes { (ppsBytes: UnsafeRawBufferPointer) -> OSStatus in
                guard let spsBase = spsBytes.bindMemory(to: UInt8.self).baseAddress,
                      let ppsBase = ppsBytes.bindMemory(to: UInt8.self).baseAddress else { return -1 }
                let pointers = [spsBase, ppsBase]
                let sizes = [sps.count, pps.count]
                return CMVideoFormatDescriptionCreateFromH264ParameterSets(
                    allocator: kCFAllocatorDefault,
                    parameterSetCount: 2,
                    parameterSetPointers: pointers,
                    parameterSetSizes: sizes,
                    nalUnitHeaderLength: 4,
                    formatDescriptionOut: &description
                )
            }
        }
        return status == noErr ? description : nil
    }

    private static func sampleBuffer(_ data: Data, format: CMVideoFormatDescription, index: Int64, sync: Bool) -> CMSampleBuffer? {
        guard !data.isEmpty else { return nil }
        var block: CMBlockBuffer?
        guard CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault,
            memoryBlock: nil,
            blockLength: data.count,
            blockAllocator: kCFAllocatorDefault,
            customBlockSource: nil,
            offsetToData: 0,
            dataLength: data.count,
            flags: kCMBlockBufferAssureMemoryNowFlag,
            blockBufferOut: &block
        ) == noErr, let block else { return nil }
        let copied = data.withUnsafeBytes { bytes -> OSStatus in
            guard let base = bytes.baseAddress else { return -1 }
            return CMBlockBufferReplaceDataBytes(with: base, blockBuffer: block, offsetIntoDestination: 0, dataLength: data.count)
        }
        guard copied == noErr else { return nil }

        var timing = CMSampleTimingInfo(
            duration: CMTime(value: 1, timescale: 30),
            presentationTimeStamp: CMTime(value: index, timescale: 30),
            decodeTimeStamp: .invalid
        )
        var size = data.count
        var sample: CMSampleBuffer?
        guard CMSampleBufferCreateReady(
            allocator: kCFAllocatorDefault,
            dataBuffer: block,
            formatDescription: format,
            sampleCount: 1,
            sampleTimingEntryCount: 1,
            sampleTimingArray: &timing,
            sampleSizeEntryCount: 1,
            sampleSizeArray: &size,
            sampleBufferOut: &sample
        ) == noErr, let sample else { return nil }

        // No timebase drives the layer: every frame is shown the moment it is decoded.
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true), CFArrayGetCount(attachments) > 0 {
            let dictionary = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
            CFDictionarySetValue(
                dictionary,
                Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
                Unmanaged.passUnretained(kCFBooleanTrue).toOpaque()
            )
            if !sync {
                CFDictionarySetValue(
                    dictionary,
                    Unmanaged.passUnretained(kCMSampleAttachmentKey_NotSync).toOpaque(),
                    Unmanaged.passUnretained(kCFBooleanTrue).toOpaque()
                )
            }
        }
        return sample
    }
}

/// One input message of the wire contract, already in window CSS pixels.
enum BrowserInput {
    case move(CGPoint)
    case down(CGPoint, button: Int)
    case up(CGPoint, button: Int)
    case wheel(CGPoint, dx: CGFloat, dy: CGFloat)
    case key(key: String, code: String, ctrl: Bool = false, alt: Bool = false, shift: Bool = false, meta: Bool = false)
    /// `paste`: the page gets it as a paste, whole and in one piece.
    case text(String, paste: Bool = false)

    /// The longest text the server takes in one message (server browsers.js TEXT_MAX), in UTF-16 units as it counts.
    static let textMax = 1_000_000

    var message: [String: JSONValue] {
        switch self {
        case .move(let point):
            return ["t": .string("move"), "x": .number(Self.round(point.x)), "y": .number(Self.round(point.y))]
        case .down(let point, let button):
            return ["t": .string("down"), "x": .number(Self.round(point.x)), "y": .number(Self.round(point.y)), "b": .number(Double(button))]
        case .up(let point, let button):
            return ["t": .string("up"), "x": .number(Self.round(point.x)), "y": .number(Self.round(point.y)), "b": .number(Double(button))]
        case .wheel(let point, let dx, let dy):
            return [
                "t": .string("wheel"), "x": .number(Self.round(point.x)), "y": .number(Self.round(point.y)),
                "dx": .number(Self.round(dx)), "dy": .number(Self.round(dy))
            ]
        case .key(let key, let code, let ctrl, let alt, let shift, let meta):
            return [
                "t": .string("key"), "key": .string(key), "code": .string(code),
                "ctrl": .bool(ctrl), "alt": .bool(alt), "shift": .bool(shift), "meta": .bool(meta)
            ]
        case .text(let text, let paste):
            return ["t": .string("text"), "text": .string(text)].merging(paste ? ["paste": .bool(true)] : [:]) { $1 }
        }
    }

    private static func round(_ value: CGFloat) -> Double { (Double(value) * 10).rounded() / 10 }
}

struct BrowserDisplay: UIViewRepresentable {
    let renderer: BrowserVideoRenderer
    /// The browser window in CSS pixels (`hello`/`display`); zero until the server named it.
    let displaySize: CGSize
    /// Whether the on-screen keyboard (this view as first responder) should be up.
    let keyboard: Bool
    let onInput: (BrowserInput) -> Void
    let onKeyboardChange: (Bool) -> Void

    func makeUIView(context: Context) -> BrowserDisplayView {
        let view = BrowserDisplayView()
        update(view)
        return view
    }

    func updateUIView(_ view: BrowserDisplayView, context: Context) {
        update(view)
    }

    private func update(_ view: BrowserDisplayView) {
        view.onInput = onInput
        view.onKeyboardChange = onKeyboardChange
        view.attach(renderer)
        view.displaySize = displaySize
        view.wantsKeyboard = keyboard
    }
}

final class BrowserDisplayView: UIView, UIKeyInput, UIGestureRecognizerDelegate {
    var onInput: ((BrowserInput) -> Void)?
    var onKeyboardChange: ((Bool) -> Void)?
    var displaySize = CGSize.zero {
        didSet { if displaySize != oldValue { setNeedsLayout() } }
    }
    var wantsKeyboard = false {
        didSet {
            guard wantsKeyboard != oldValue else { return }
            if wantsKeyboard {
                if window != nil { _ = becomeFirstResponder() }
            } else if isFirstResponder {
                _ = resignFirstResponder()
            }
        }
    }

    private weak var videoLayer: AVSampleBufferDisplayLayer?
    /// The rectangle the window is drawn into, and its factor from CSS pixels to points (1 while the window matches the view).
    private var videoRect = CGRect.zero
    private var videoScale: CGFloat = 1

    // Wheel: the pan's deltas are summed and sent once per screen frame; after the finger lifts the motion coasts out.
    private var displayLink: CADisplayLink?
    private var wheelPoint = CGPoint.zero
    private var pendingWheel = CGVector.zero
    private var coastVelocity = CGVector.zero
    private var coasting = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = CbColor.ui(.ground)
        clipsToBounds = true
        isMultipleTouchEnabled = false
        isAccessibilityElement = true
        accessibilityIdentifier = "browser-canvas"
        accessibilityLabel = L("Browser view")
        accessibilityTraits = .allowsDirectInteraction

        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap))
        addGestureRecognizer(tap)

        let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan))
        pan.maximumNumberOfTouches = 1
        pan.delegate = self
        addGestureRecognizer(pan)

        let press = UILongPressGestureRecognizer(target: self, action: #selector(handleLongPress))
        press.minimumPressDuration = 0.5
        addGestureRecognizer(press)
        tap.require(toFail: press)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    deinit {
        displayLink?.invalidate()
    }

    func attach(_ renderer: BrowserVideoRenderer) {
        guard videoLayer !== renderer.layer else { return }
        videoLayer?.removeFromSuperlayer()
        layer.addSublayer(renderer.layer)
        videoLayer = renderer.layer
        setNeedsLayout()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil {
            stopWheel()
        } else if wantsKeyboard, !isFirstResponder {
            _ = becomeFirstResponder()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let box = bounds.size
        let window = displaySize.width > 0 && displaySize.height > 0 ? displaySize : box
        guard box.width > 0, box.height > 0, window.width > 0, window.height > 0 else { return }
        // 1:1 when the window fits; otherwise fitted, top left — the same corner the window grows from.
        videoScale = min(1, box.width / window.width, box.height / window.height)
        videoRect = CGRect(x: 0, y: 0, width: window.width * videoScale, height: window.height * videoScale)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        videoLayer?.frame = videoRect
        CATransaction.commit()
    }

    /// View point → window CSS pixel, clamped to the window.
    private func windowPoint(_ point: CGPoint) -> CGPoint {
        let window = displaySize.width > 0 ? displaySize : bounds.size
        return CGPoint(
            x: max(0, min(window.width, (point.x - videoRect.minX) / videoScale)),
            y: max(0, min(window.height, (point.y - videoRect.minY) / videoScale))
        )
    }

    // ── Touch ──

    @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
        stopWheel()
        let point = windowPoint(recognizer.location(in: self))
        onInput?(.move(point))
        onInput?(.down(point, button: 0))
        onInput?(.up(point, button: 0))
        // A tap on a page field should let the user type at once — the keyboard stays where the user put it, though: it is
        // toggled only by the button (a tap that would open it on every link would cover half the page).
    }

    @objc private func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
        guard recognizer.state == .began else { return }
        stopWheel()
        let point = windowPoint(recognizer.location(in: self))
        onInput?(.move(point))
        onInput?(.down(point, button: 2))
        onInput?(.up(point, button: 2))
    }

    @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
        switch recognizer.state {
        case .began:
            coasting = false
            coastVelocity = .zero
            wheelPoint = windowPoint(recognizer.location(in: self))
            onInput?(.move(wheelPoint))
            startDisplayLink()
        case .changed:
            let translation = recognizer.translation(in: self)
            recognizer.setTranslation(.zero, in: self)
            // Natural scrolling: the content follows the finger. Finger up (negative translation) → content up → positive dy.
            pendingWheel.dx -= translation.x / videoScale
            pendingWheel.dy -= translation.y / videoScale
        case .ended:
            let velocity = recognizer.velocity(in: self)
            coastVelocity = CGVector(dx: -velocity.x / videoScale, dy: -velocity.y / videoScale)
            coasting = hypot(coastVelocity.dx, coastVelocity.dy) > 80
            if !coasting { flushWheel(); stopWheel() }
        default:
            stopWheel()
        }
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool {
        // The drawer's swipe recognizer on the window runs alongside, as before.
        true
    }

    private func startDisplayLink() {
        guard displayLink == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(step))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    @objc private func step(_ link: CADisplayLink) {
        if coasting {
            let elapsed = max(1.0 / 120, link.targetTimestamp - link.timestamp)
            pendingWheel.dx += coastVelocity.dx * elapsed
            pendingWheel.dy += coastVelocity.dy * elapsed
            // About the deceleration of a UIScrollView: the velocity halves in roughly a quarter of a second.
            let decay = pow(0.06, elapsed)
            coastVelocity = CGVector(dx: coastVelocity.dx * decay, dy: coastVelocity.dy * decay)
            if hypot(coastVelocity.dx, coastVelocity.dy) < 25 {
                flushWheel()
                stopWheel()
                return
            }
        }
        flushWheel()
    }

    private func flushWheel() {
        guard abs(pendingWheel.dx) >= 0.5 || abs(pendingWheel.dy) >= 0.5 else { return }
        onInput?(.wheel(wheelPoint, dx: pendingWheel.dx, dy: pendingWheel.dy))
        pendingWheel = .zero
    }

    private func stopWheel() {
        coasting = false
        coastVelocity = .zero
        pendingWheel = .zero
        displayLink?.invalidate()
        displayLink = nil
    }

    // ── Keyboard: this view is the text field ──
    //
    // The on-screen keyboard types straight into the page: characters go as `text`, return/tab/backspace as `key`. A hardware
    // keyboard additionally reaches arrows, escape, page keys and ⌘ shortcuts through `pressesBegan`.

    var autocorrectionType: UITextAutocorrectionType = .no
    var autocapitalizationType: UITextAutocapitalizationType = .none
    var spellCheckingType: UITextSpellCheckingType = .no
    var smartQuotesType: UITextSmartQuotesType = .no
    var smartDashesType: UITextSmartDashesType = .no
    var smartInsertDeleteType: UITextSmartInsertDeleteType = .no
    var keyboardType: UIKeyboardType = .default
    var returnKeyType: UIReturnKeyType = .default

    override var canBecomeFirstResponder: Bool { true }

    override func becomeFirstResponder() -> Bool {
        let became = super.becomeFirstResponder()
        if became { onKeyboardChange?(true) }
        return became
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { onKeyboardChange?(false) }
        return resigned
    }

    var hasText: Bool { true }

    func insertText(_ text: String) {
        // Return and tab of the on-screen keyboard arrive as characters; the page expects the keys.
        var run = ""
        for character in text {
            switch character {
            case "\n", "\r":
                flushText(&run)
                onInput?(.key(key: "Enter", code: "Enter"))
            case "\t":
                flushText(&run)
                onInput?(.key(key: "Tab", code: "Tab"))
            default:
                run.append(character)
            }
        }
        flushText(&run)
    }

    private func flushText(_ run: inout String) {
        guard !run.isEmpty else { return }
        onInput?(.text(run))
        run = ""
    }

    func deleteBackward() {
        onInput?(.key(key: "Backspace", code: "Backspace"))
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        var unhandled = Set<UIPress>()
        for press in presses {
            guard let key = press.key, let input = Self.keyInput(for: key) else {
                unhandled.insert(press)
                continue
            }
            // ⌘V pastes the PHONE's clipboard as text — Chrome's own paste would read the server's clipboard.
            if key.modifierFlags.contains(.command), key.charactersIgnoringModifiers.lowercased() == "v" {
                if let text = UIPasteboard.general.string, !text.isEmpty { onInput?(.text(text, paste: true)) }
                continue
            }
            onInput?(input)
        }
        if !unhandled.isEmpty { super.pressesBegan(unhandled, with: event) }
    }

    /// A hardware key that is not plain text: a named key, or any key with ⌘, ctrl or alt. nil → the system turns it into
    /// `insertText`.
    static func keyInput(for key: UIKey) -> BrowserInput? {
        let flags = key.modifierFlags
        let ctrl = flags.contains(.control)
        let alt = flags.contains(.alternate)
        let shift = flags.contains(.shift)
        let meta = flags.contains(.command)
        if let named = namedKeys[key.keyCode] {
            return .key(key: named, code: named, ctrl: ctrl, alt: alt, shift: shift, meta: meta)
        }
        guard ctrl || meta || alt else { return nil }
        // alt alone types characters on Apple layouts (å, @ …) — that stays text.
        if alt, !ctrl, !meta { return nil }
        let character = key.charactersIgnoringModifiers
        guard !character.isEmpty else { return nil }
        return .key(key: character.lowercased(), code: domCode(character), ctrl: ctrl, alt: alt, shift: shift, meta: meta)
    }

    private static let namedKeys: [UIKeyboardHIDUsage: String] = [
        .keyboardReturnOrEnter: "Enter", .keypadEnter: "Enter", .keyboardTab: "Tab",
        .keyboardDeleteOrBackspace: "Backspace", .keyboardDeleteForward: "Delete", .keyboardEscape: "Escape",
        .keyboardLeftArrow: "ArrowLeft", .keyboardRightArrow: "ArrowRight", .keyboardUpArrow: "ArrowUp", .keyboardDownArrow: "ArrowDown",
        .keyboardHome: "Home", .keyboardEnd: "End", .keyboardPageUp: "PageUp", .keyboardPageDown: "PageDown",
        .keyboardF1: "F1", .keyboardF2: "F2", .keyboardF3: "F3", .keyboardF4: "F4", .keyboardF5: "F5", .keyboardF6: "F6",
        .keyboardF7: "F7", .keyboardF8: "F8", .keyboardF9: "F9", .keyboardF10: "F10", .keyboardF11: "F11", .keyboardF12: "F12"
    ]

    /// The DOM `code` of a character key: "KeyA", "Digit1", otherwise the character itself.
    private static func domCode(_ character: String) -> String {
        guard character.count == 1, let scalar = character.uppercased().unicodeScalars.first else { return character }
        if ("A"..."Z").contains(Character(scalar)) { return "Key\(Character(scalar))" }
        if ("0"..."9").contains(Character(scalar)) { return "Digit\(Character(scalar))" }
        return character
    }
}
