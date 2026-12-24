import SwiftUI
import UIKit
import WebKit

// ── The file viewer (spec "Datei-Viewer" step 3) ─────────────────────────────────────────────────────────────────────────
//
// The web viewer itself, inside the app: `Viewer/viewer.html` is built from the web client's viewer (web/tools/viewer-app.mjs, before
// every app build by mobile/*.command and the UI-test build; ignored by git) and loaded from the app bundle into a WKWebView — no
// network and no sign-in in the web view (E5). The app hands the file's text over; an image of the document or a linked file the page
// asks for over `cbase-file://f/?path=…`, and the app answers with its own signed-in client (`fetch`). The page reports back over the
// message handler `cbase`: ready, the table of contents (a menu here, E6), a link to another file (opened here, with Back), a link
// outward (Safari).
//
// iPhone and iPad: pinch changes the text size (kept per device, E8), the system's find bar searches (⌘F on a keyboard), full screen
// lifts the viewer out of the sheet. Without the built file (a build from Xcode that skipped the script) the hosts keep their native
// text view — `FileViewer.available`.
//
// Which files the web viewer draws: Markdown, code and text, CSV/TSV, JSON/YAML/TOML and HTML — the text kinds of web
// lib/viewer/kind.ts (the extension lists are bound to it, web/test/viewer-ios.test.mjs). Images, PDF, office documents, audio and video
// stay native.

enum FileViewer {
    static let markdown: Set<String> = ["md", "markdown", "mdown", "mkd", "mdx"]
    static let table: Set<String> = ["csv", "tsv", "tab"]
    static let tree: Set<String> = ["json", "jsonc", "json5", "geojson", "webmanifest", "yaml", "yml", "toml", "ipynb"]
    static let html: Set<String> = ["html", "htm", "xhtml"]
    static let code: Set<String> = [
        "txt", "log", "text", "output", "jsonl", "ndjson", "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rb", "go", "rs", "java", "kt", "kts", "swift", "c", "h", "cc",
        "cpp", "hpp", "cs", "php", "sh", "bash", "zsh", "fish", "ps1", "sql", "css", "scss", "sass", "less", "xml", "xsd", "plist", "ini",
        "cfg", "conf", "env", "properties", "gradle", "make", "mk", "cmake", "dockerfile", "proto", "graphql", "gql", "lua", "r", "pl",
        "dart", "scala", "clj", "ex", "exs", "erl", "hs", "ml", "vue", "svelte", "astro", "tf", "hcl", "nix", "zig", "diff", "patch", "lock",
        "gitignore", "editorconfig", "tex", "rst", "adoc",
    ]

    static func ext(_ path: String) -> String {
        let name = (path as NSString).lastPathComponent.lowercased()
        if name == "dockerfile" { return "dockerfile" }
        if name == "makefile" { return "make" }
        return (name as NSString).pathExtension
    }

    /// Drawn by the web viewer.
    static func draws(_ path: String) -> Bool {
        let e = ext(path)
        return markdown.contains(e) || table.contains(e) || tree.contains(e) || html.contains(e) || code.contains(e)
    }

    /// Has a rendered view beside its source (the Preview | Source switch). Not Markdown: it is drawn and edited in ONE surface
    /// (ops spec 2026-12-21 "Live-Editor").
    static func hasPreview(_ path: String) -> Bool {
        let e = ext(path)
        return table.contains(e) || tree.contains(e) || html.contains(e)
    }

    /// Drawn and edited in place by the viewer's live editor — no Preview | Source.
    static func live(_ path: String) -> Bool { markdown.contains(ext(path)) }

    static var page: URL? { Bundle.main.url(forResource: "viewer", withExtension: "html") }
    static var available: Bool { page != nil }

    /// The reading place per file (ops spec 2026-12-21 "Live-Editor"): the page reports it on every scroll, the next view of the file
    /// (a new web view) gets it back — another file and Back, the sheet closed and opened again. For the app's life.
    @MainActor static var places: [String: [String: Double]] = [:]

    static let fontKey = "cbase.viewer.font"
    static let fontRange = 11...28
}

/// Preview (the viewer) or Source (the text, the editor of an own file).
enum FileViewMode: String, CaseIterable, Identifiable {
    case preview, source
    var id: String { rawValue }
    var title: String { self == .preview ? L("Preview") : L("Source##mode") }
}

struct FileOutlineEntry: Identifiable, Hashable {
    let id: String
    let level: Int
    let text: String
}

@MainActor
final class FileViewerModel: ObservableObject {
    @Published var outline: [FileOutlineEntry] = []
    @Published var font: Int
    @Published var failed = ""
    fileprivate weak var webView: WKWebView?
    fileprivate var ready = false
    private var shown: [String: Any]?
    /// Answers the page's `cbase-file:` requests (an image of the document, a linked file).
    var fetch: (String) async throws -> Data = { _ in throw URLError(.fileDoesNotExist) }
    var onLink: (String) -> Void = { _ in }
    /// An edit in the live editor (only for a file shown editable).
    var onEdit: (String) -> Void = { _ in }
    /// The text the page reported last: the host hands it back as its new text, which must not be shown anew (the caret would jump).
    var echo: String?

    init() {
        let saved = UserDefaults.standard.integer(forKey: FileViewer.fontKey)
        font = FileViewer.fontRange.contains(saved) ? saved : 15
    }

    func show(path: String, name: String, text: String, rendered: Bool = true, anchor: String? = nil, editable: Bool = false, dark: Bool) {
        var accent = "#a94c2d"
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        let resolved = UIColor(Color.accentColor).resolvedColor(with: UITraitCollection(userInterfaceStyle: dark ? .dark : .light))
        if resolved.getRed(&r, green: &g, blue: &b, alpha: &a) {
            accent = String(format: "#%02x%02x%02x", Int(r * 255), Int(g * 255), Int(b * 255))
        }
        echo = nil
        shown = ["place": FileViewer.places[path] as Any, "path": path, "name": name, "text": text, "rendered": rendered, "font": font, "anchor": anchor as Any, "editable": editable,
                 "dark": dark, "lang": Loc.lang.rawValue, "accent": accent]
        send()
    }

    func setFont(_ n: Int, keep: Bool = true) {
        let v = min(max(n, FileViewer.fontRange.lowerBound), FileViewer.fontRange.upperBound)
        font = v
        if keep { UserDefaults.standard.set(v, forKey: FileViewer.fontKey) }
        call("window.cbaseViewer.setFont(\(v))")
    }

    func setTheme(dark: Bool) { call("window.cbaseViewer.setTheme(\(dark))") }

    func scroll(to id: String) {
        guard let json = try? JSONSerialization.data(withJSONObject: [id]), let arg = String(data: json, encoding: .utf8) else { return }
        call("window.cbaseViewer.scrollTo(\(arg)[0])")
    }

    func find() { webView?.findInteraction?.presentFindNavigator(showingReplace: false) }

    fileprivate func pageReady() {
        ready = true
        send()
    }

    private func send() {
        guard ready, let shown, let json = try? JSONSerialization.data(withJSONObject: shown),
              let arg = String(data: json, encoding: .utf8) else { return }
        call("window.cbaseViewer.show(\(arg))")
    }

    private func call(_ js: String) {
        guard ready else { return }
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }
}

/// The web view itself. One per shown viewer; the page is loaded once and gets each file over `show`.
struct FileViewerWeb: UIViewRepresentable {
    @ObservedObject var model: FileViewerModel

    func makeCoordinator() -> Coordinator { Coordinator(model) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(context.coordinator.files, forURLScheme: "cbase-file")
        config.userContentController.add(WeakMessages(context.coordinator), name: "cbase")
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.allowsLinkPreview = false
        view.isFindInteractionEnabled = true
        view.navigationDelegate = context.coordinator
        view.accessibilityIdentifier = "file-viewer"
        let pinch = UIPinchGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.pinch(_:)))
        pinch.delegate = context.coordinator
        view.addGestureRecognizer(pinch)
        model.webView = view
        if let page = FileViewer.page {
            view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        } else {
            model.failed = L("The viewer is missing from this build.")
        }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    /// A jump of the page (a heading, a kept reading place): WebKit's native scroll layer of the document keeps its own offset and hands
    /// it back after a write from the page, so the app moves that layer — the largest scroller inside the web view.
    static func scroll(_ web: WKWebView, to top: Double) {
        var best: UIScrollView?
        func walk(_ v: UIView) {
            if let s = v as? UIScrollView, s !== web.scrollView, s.contentSize.height > (best?.contentSize.height ?? 0) { best = s }
            v.subviews.forEach(walk)
        }
        walk(web.scrollView)
        guard let s = best else { return }
        let most = max(0, s.contentSize.height - s.bounds.height)
        s.setContentOffset(CGPoint(x: s.contentOffset.x, y: min(max(0, top), most)), animated: false)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "cbase")
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, UIGestureRecognizerDelegate {
        let model: FileViewerModel
        let files: FileSchemeHandler
        private var pinchStart = 15

        init(_ model: FileViewerModel) {
            self.model = model
            self.files = FileSchemeHandler(model)
        }

        fileprivate func receive(_ body: Any) {
            guard let m = body as? [String: Any], let type = m["type"] as? String else { return }
            switch type {
            case "ready": model.pageReady()
            case "outline":
                let list = (m["entries"] as? [[String: Any]]) ?? []
                model.outline = list.compactMap { e in
                    guard let id = e["id"] as? String, !id.isEmpty else { return nil }
                    return FileOutlineEntry(id: id, level: (e["level"] as? Int) ?? 1, text: (e["text"] as? String) ?? id)
                }
            case "link":
                if let path = m["path"] as? String { model.onLink(path) }
            case "scroll":
                if let top = m["top"] as? Double, let web = model.webView { FileViewerWeb.scroll(web, to: top) }
            case "place":
                if let path = m["path"] as? String, let pos = m["pos"] as? Double, let past = m["past"] as? Double {
                    FileViewer.places[path] = ["pos": pos, "past": past]
                }
            case "change":
                if let text = m["text"] as? String { model.echo = text; model.onEdit(text) }
            case "external":
                if let href = m["href"] as? String, let url = URL(string: href), ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
                    UIApplication.shared.open(url)
                }
            default: break
            }
        }

        // The page never navigates: only the bundled file itself and the sandboxed frames of an HTML file load.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            let url = action.request.url
            if url?.isFileURL == true, url?.lastPathComponent == "viewer.html" { return .allow }
            if url?.scheme == "about" { return .allow }
            if action.navigationType == .linkActivated, let url, ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
                await UIApplication.shared.open(url)
            }
            return .cancel
        }

        @objc func pinch(_ g: UIPinchGestureRecognizer) {
            switch g.state {
            case .began: pinchStart = model.font
            case .changed: model.setFont(Int((CGFloat(pinchStart) * g.scale).rounded()), keep: false)
            case .ended: model.setFont(Int((CGFloat(pinchStart) * g.scale).rounded()))
            default: break
            }
        }

        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }
}

/// The message handler holds its coordinator weakly (a WKUserContentController keeps its handlers alive — a cycle otherwise).
private final class WeakMessages: NSObject, WKScriptMessageHandler {
    weak var target: FileViewerWeb.Coordinator?
    init(_ target: FileViewerWeb.Coordinator) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let body = message.body
        Task { @MainActor [weak target] in target?.receive(body) }
    }
}

/// `cbase-file://f/?path=<relative path>`: the page's images and linked files, fetched by the app's signed-in client.
final class FileSchemeHandler: NSObject, WKURLSchemeHandler {
    private weak var model: FileViewerModel?
    /// Tasks WebKit has stopped: answering one of them would throw.
    private var stopped = Set<ObjectIdentifier>()

    init(_ model: FileViewerModel) { self.model = model }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        guard let url = task.request.url,
              let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "path" })?.value,
              !path.isEmpty, !path.hasPrefix("/"), !path.split(separator: "/").contains("..") else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        Task { @MainActor in
            // Always forgotten afterwards: an id is a memory address, a later task may get the same one.
            defer { self.stopped.remove(id) }
            do {
                guard let model else { throw URLError(.cancelled) }
                let data = try await model.fetch(path)
                guard !self.stopped.contains(id) else { return }
                let response = URLResponse(url: url, mimeType: Self.mime(path), expectedContentLength: data.count, textEncodingName: nil)
                task.didReceive(response)
                task.didReceive(data)
                task.didFinish()
            } catch {
                guard !self.stopped.contains(id) else { return }
                task.didFailWithError(error)
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        stopped.insert(ObjectIdentifier(task))
    }

    static func mime(_ path: String) -> String {
        switch FileViewer.ext(path) {
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "webp": return "image/webp"
        case "svg": return "image/svg+xml"
        case "avif": return "image/avif"
        default: return "application/octet-stream"
        }
    }
}

/// A file in the viewer with its toolbar: the table of contents as a menu, text size, find, full screen. A link to another file of the
/// same place opens here, with Back. `fetch` reads a file next to it (the host's route: artifacts, outputs, folder context, project).
struct FileViewerScreen: View {
    let path: String
    let name: String
    let text: String
    var rendered = true
    var anchor: String? = nil
    let fetch: (String) async throws -> Data
    /// In the full-screen cover: no further full-screen button, a Done instead.
    var covering = false
    /// No navigation bar around it (the code tab): the menu and Back stand in a row of their own above the file.
    var ownBar = false
    /// Edits of the host's file in the live editor (Markdown of an own file); nil: read-only. A file opened by a link is read-only.
    var onEdit: ((String) -> Void)? = nil

    @StateObject private var model = FileViewerModel()
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dismiss) private var dismiss
    /// Files opened by a link, the last on top (path, text); empty: the host's file.
    @State private var trail: [(path: String, text: String)] = []
    @State private var full = false
    @State private var linkError = ""

    private var current: (path: String, text: String) { trail.last ?? (path, text) }

    var body: some View {
        VStack(spacing: 0) {
            if ownBar {
                HStack(spacing: 12) {
                    if !trail.isEmpty { backButton }
                    Spacer()
                    optionsMenu
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 6)
            }
            FileViewerWeb(model: model)
        }
            .ignoresSafeArea(edges: .bottom)
            .overlay {
                if !model.failed.isEmpty {
                    ContentUnavailableView(L("No preview"), systemImage: "doc", description: Text(model.failed))
                }
            }
            .onAppear {
                model.fetch = fetch
                model.onLink = { follow($0) }
                model.onEdit = { onEdit?($0) }
                present()
            }
            // The host's new text: its own edit coming back is not shown anew (the caret stays), a change from elsewhere is.
            .onChange(of: FileText(text)) { _, t in if trail.isEmpty && t != model.echo.map(FileText.init) { present() } }
            .onChange(of: rendered) { _, _ in present() }
            // The host's file became editable (its draft loaded) or read-only (stale): show it again with the new right and handler.
            .onChange(of: onEdit != nil) { _, _ in
                model.onEdit = { onEdit?($0) }
                present()
            }
            .onChange(of: scheme) { _, s in model.setTheme(dark: s == .dark) }
            .toolbar {
                if !ownBar {
                    if !trail.isEmpty {
                        ToolbarItem(placement: .topBarLeading) { backButton }
                    }
                    ToolbarItem(placement: .topBarTrailing) { optionsMenu }
                }
                if covering {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(L("Done")) { dismiss() }
                    }
                }
            }
            .alert(L("Could not open the file"), isPresented: Binding(get: { !linkError.isEmpty }, set: { if !$0 { linkError = "" } })) {
                Button(L("OK"), role: .cancel) {}
            } message: { Text(linkError) }
            .fullScreenCover(isPresented: $full) {
                NavigationStack {
                    FileViewerScreen(path: current.path, name: (current.path as NSString).lastPathComponent, text: current.text,
                                     rendered: rendered, fetch: fetch, covering: true, onEdit: trail.isEmpty ? onEdit : nil)
                        .navigationTitle((current.path as NSString).lastPathComponent)
                        .navigationBarTitleDisplayMode(.inline)
                }
            }
    }

    private var backButton: some View {
        Button {
            trail.removeLast()
            present()
        } label: { Label(L("Back"), systemImage: "chevron.backward") }
            .accessibilityIdentifier("viewer-back")
    }

    private var optionsMenu: some View {
        Menu {
            if model.outline.count > 1 {
                Section(L("Table of contents")) {
                    ForEach(model.outline) { e in
                        Button(String(repeating: "   ", count: max(0, e.level - 1)) + e.text) { model.scroll(to: e.id) }
                    }
                }
            }
            Section(L("Text size")) {
                Button { model.setFont(model.font + 1) } label: { Label(L("Larger text"), systemImage: "textformat.size.larger") }
                Button { model.setFont(model.font - 1) } label: { Label(L("Smaller text"), systemImage: "textformat.size.smaller") }
                Button(L("Reset")) { model.setFont(15) }
            }
            Button { model.find() } label: { Label(L("Find in document"), systemImage: "magnifyingglass") }
            if !covering {
                Button { full = true } label: { Label(L("Full screen"), systemImage: "arrow.up.left.and.arrow.down.right") }
            }
        } label: {
            Label(L("Reading options"), systemImage: "list.bullet.indent")
        }
        .accessibilityIdentifier("viewer-options")
    }

    private func present() {
        // The table of contents belongs to the shown document: a file without headings (code, a table) sends none — clear it first.
        model.outline = []
        let c = current
        model.show(path: c.path, name: (c.path as NSString).lastPathComponent, text: c.text, rendered: rendered,
                   anchor: trail.isEmpty ? anchor : nil, editable: trail.isEmpty && onEdit != nil, dark: scheme == .dark)
    }

    /// A link to another file next to this one: read it and show it here (a kind the viewer does not draw is offered as an error).
    private func follow(_ target: String) {
        guard FileViewer.draws(target) else {
            linkError = L("This file can be downloaded and shared.")
            return
        }
        Task {
            do {
                let data = try await fetch(target)
                trail.append((target, String(decoding: data, as: UTF8.self)))
                present()
            } catch {
                linkError = error.localizedDescription
            }
        }
    }
}

/// Preview | Source above a file that has both (Markdown, tables, trees, HTML; for an own file also code).
struct FileViewModePicker: View {
    @Binding var mode: FileViewMode
    var body: some View {
        Picker(L("View"), selection: $mode) {
            ForEach(FileViewMode.allCases) { Text($0.title).tag($0) }
        }
        .pickerStyle(.segmented)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .accessibilityIdentifier("viewer-mode")
    }
}
