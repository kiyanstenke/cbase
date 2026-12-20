import Foundation
import SwiftUI

// ── Links to a file (spec "Datei-Viewer" E14, step 3) ────────────────────────────────────────────────────────────────────
//
// The web's "Copy link" on a file or a heading gives `https://<server>/workspaces/?ws=<id>&chat=<id>&view=<source>&at=<anchor>`
// (web/src/lib/viewer/source.ts `viewLink`; `view` is base64url JSON of the file's source). On a device with the app such a link opens
// the app (Universal Link: the server answers `/.well-known/apple-app-site-association`, the app carries the associated domain when the
// build names one). Here it is read — the same checks as `checkSource` on the web, bound by web/test/viewer-ios.test.mjs — and only
// for the server this app is signed in to: the app opens the chat and shows the file over it (`MobileChatView`, `viewJump`).

enum ViewSource: Equatable, Sendable {
    case output(chatId: String, path: String)
    case artifact(chatId: String, path: String, from: String?)
    case context(folderId: String, path: String)

    var path: String {
        switch self {
        case .output(_, let p), .artifact(_, let p, _), .context(_, let p): return p
        }
    }

    /// The route that reads a file of the same place (`path` relative to it), for display (`inline=1`).
    func request(_ path: String) -> (String, [URLQueryItem]) {
        let q = [URLQueryItem(name: "path", value: path), URLQueryItem(name: "inline", value: "1")]
        switch self {
        case .output(let chat, _): return ("/api/chats/\(chat)/outputs/file", q)
        case .context(let folder, _): return ("/api/chat-folders/\(folder)/context/download", q)
        case .artifact(let chat, _, let from):
            let owner = from.flatMap { $0 != chat ? [URLQueryItem(name: "chatId", value: $0)] : nil } ?? []
            return ("/api/chats/\(chat)/artifacts/download", q + owner)
        }
    }
}

struct ViewJump: Equatable, Identifiable {
    let chatId: String
    let source: ViewSource
    let anchor: String?
    var id: String { "\(chatId):\(source.path):\(anchor ?? "")" }
}

enum ViewLinks {
    private static func isId(_ s: String) -> Bool {
        !s.isEmpty && s.count <= 128 && s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }
    }

    private static func isPath(_ s: String) -> Bool {
        !s.isEmpty && s.count <= 4096 && !s.hasPrefix("/") && !s.contains("\\") && !s.contains("\0")
            && !s.split(separator: "/", omittingEmptySubsequences: false).contains("..")
    }

    /// The source from the `view` parameter, or nil for anything foreign or broken.
    static func source(_ encoded: String) -> ViewSource? {
        var b64 = encoded.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = o["type"] as? String, let path = o["path"] as? String, isPath(path) else { return nil }
        switch type {
        case "output":
            guard let chat = o["chatId"] as? String, isId(chat) else { return nil }
            return .output(chatId: chat, path: path)
        case "artifact":
            guard let chat = o["chatId"] as? String, isId(chat) else { return nil }
            let from = o["from"] as? String
            if let from, !isId(from) { return nil }
            return .artifact(chatId: chat, path: path, from: from)
        case "context":
            guard let folder = o["folderId"] as? String, isId(folder) else { return nil }
            return .context(folderId: folder, path: path)
        default:
            return nil
        }
    }

    /// A link of `server` (scheme and host must match; anything else is not ours) → workspace, chat and the file to show.
    static func parse(_ url: URL, server: URL?) -> (workspaceId: String, jump: ViewJump)? {
        guard let server, url.scheme?.lowercased() == "https" || url.scheme == server.scheme,
              url.host?.lowercased() == server.host?.lowercased(), url.port == server.port,
              url.path.hasPrefix("/workspaces"),
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        let value = { (k: String) in items.first(where: { $0.name == k })?.value ?? "" }
        let ws = value("ws"), chat = value("chat")
        guard isId(chat), ws.isEmpty || isId(ws), let source = source(value("view")) else { return nil }
        let at = value("at")
        return (ws, ViewJump(chatId: chat, source: source, anchor: at.isEmpty || at.count > 512 ? nil : at))
    }
}

/// The file of a link, over the chat it belongs to: loaded by its source's route, shown in the viewer (read only).
struct ViewJumpSheet: View {
    let jump: ViewJump
    let client: APIClient
    @Environment(\.dismiss) private var dismiss
    @State private var text: String?
    @State private var error = ""

    private var name: String { (jump.source.path as NSString).lastPathComponent }

    var body: some View {
        NavigationStack {
            Group {
                if let text {
                    FileViewerScreen(path: jump.source.path, name: name, text: text, anchor: jump.anchor) { p in
                        let (route, query) = jump.source.request(p)
                        return try await client.data(route, query: query)
                    }
                } else if !error.isEmpty {
                    ContentUnavailableView(L("Could not open the file"), systemImage: "doc", description: Text(error))
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "view-jump-close") { dismiss() } }
        }
        .task(id: jump.id) {
            guard FileViewer.draws(jump.source.path), FileViewer.available else {
                error = L("This file can be downloaded and shared.")
                return
            }
            do {
                let (route, query) = jump.source.request(jump.source.path)
                text = String(decoding: try await client.data(route, query: query), as: UTF8.self)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
