import Foundation

// Child chats in the chat list: the pure rules, a twin of `web/src/lib/chat-tree.ts` (bound by
// `web/test/chat-tree-ios-binding.test.mjs`, which runs this file under `xcrun swift`; hence Foundation only, no SwiftUI).
//
// A chat whose `parentChatId` names another chat is that chat's CHILD (a chat a coding agent started, or the child chat of a
// graph workflow's background run). It stands slightly indented DIRECTLY below its parent, whatever its age or the sort order;
// a chevron on the parent collapses its children (remembered per chat on this device, `AppState.collapsedChats`, default
// expanded). Two levels are visible; deeper descendants stay on the second. A child in another folder than its parent
// keeps it and still stands below its parent, there and only there (`places`). One whose parent is not in the same list (search,
// another section, archived) is a normal top-level row.

/// What the tree reads on a chat.
protocol ChatTreeNode {
    var id: String { get }
    var parentChatId: String? { get }
}

extension Chat: ChatTreeNode {}

/// One visible row of the list.
struct ChatTreeRow<C: ChatTreeNode>: Identifiable {
    let chat: C
    /// 0 = top level, 1 = child, 2 = grandchild AND every deeper descendant.
    let depth: Int
    /// Direct children in the same list (0 = no chevron).
    let children: Int
    /// Its children are shown (meaningful only with `children > 0`).
    let expanded: Bool
    var id: String { chat.id }
}

/// What the server does with a deleted chat's descendants (`DELETE /api/chats/:id?children=…`).
enum ChildrenChoice: String {
    case delete
    case detach
}

enum ChatTree {
    /// Indentation per level in pt (the web's px).
    static let indent: Double = 14
    /// The deepest visible level.
    static let maxDepth = 2

    /// Chat id → the chat whose folder says where in the list it stands: the topmost one above it that is in `chats`, or itself. In a
    /// cycle every chat stands where it is.
    static func places<C: ChatTreeNode>(_ chats: [C]) -> [String: C] {
        let byId = Dictionary(chats.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var places: [String: C] = [:]
        for c in chats {
            var seen = Set<String>(), at = c, up: C? = c
            while let one = up {
                guard seen.insert(one.id).inserted else { at = c; break }
                at = one
                up = one.parentChatId.flatMap { byId[$0] }
            }
            places[c.id] = at
        }
        return places
    }

    /// The list as rows: every chat once, children directly below their parent in the order of `chats`; the children of a
    /// collapsed parent are left out. A parent outside `chats` (or a self-reference, or a cycle) makes the chat a top-level row.
    static func rows<C: ChatTreeNode>(_ chats: [C], collapsed: Set<String> = []) -> [ChatTreeRow<C>] {
        let present = Set(chats.map(\.id))
        var kids: [String: [C]] = [:]
        var roots: [C] = []
        for c in chats {
            if let p = c.parentChatId, p != c.id, present.contains(p) {
                kids[p, default: []].append(c)
            } else {
                roots.append(c)
            }
        }
        var rows: [ChatTreeRow<C>] = []
        var placed = Set<String>()
        func hide(_ c: C) {
            guard !placed.contains(c.id) else { return }
            placed.insert(c.id)
            for k in kids[c.id] ?? [] { hide(k) }
        }
        func walk(_ c: C, _ level: Int) {
            guard !placed.contains(c.id) else { return }
            placed.insert(c.id)
            // Only what is not placed yet: in a broken cycle the chat that stands above would otherwise count as a child below.
            let below = (kids[c.id] ?? []).filter { !placed.contains($0.id) }
            let expanded = !collapsed.contains(c.id)
            rows.append(ChatTreeRow(chat: c, depth: min(level, maxDepth), children: below.count, expanded: expanded))
            if expanded {
                for k in below { walk(k, level + 1) }
            } else {
                // Collapsed: the descendants count as placed, otherwise the cycle rule below would lift them to the top level.
                for k in below { hide(k) }
            }
        }
        for r in roots { walk(r, 0) }
        // A cycle has no root inside `chats`: its chats stand as top-level rows instead of vanishing.
        for c in chats where !placed.contains(c.id) { walk(c, 0) }
        return rows
    }

    /// The topmost chat above `id` as far as the list knows them: another one means that the chat is in another tree now.
    static func top<C: ChatTreeNode>(_ chats: [C], of id: String) -> String {
        let parents = Dictionary(chats.map { ($0.id, $0.parentChatId ?? "") }) { a, _ in a }
        var seen: Set<String> = [], at = id
        while seen.insert(at).inserted, let up = parents[at], !up.isEmpty { at = up }
        return at
    }

    /// The descendants of `id` the list knows. Archived descendants are not in it: the server counts (409 HAS_CHILDREN).
    static func descendants<C: ChatTreeNode>(_ chats: [C], of id: String) -> [String] {
        var kids: [String: [String]] = [:]
        for c in chats {
            guard let p = c.parentChatId, p != c.id else { continue }
            kids[p, default: []].append(c.id)
        }
        var seen: Set<String> = [id]
        var out: [String] = []
        var stack = kids[id] ?? []
        while let k = stack.popLast() {
            guard !seen.contains(k) else { continue }
            seen.insert(k)
            out.append(k)
            stack.append(contentsOf: kids[k] ?? [])
        }
        return out
    }

    /// The DELETE of a chat: path and query (`nil` = the plain DELETE, which the server refuses with 409 HAS_CHILDREN for a
    /// chat with descendants).
    static func deleteRequest(_ id: String, _ children: ChildrenChoice?) -> (path: String, query: [URLQueryItem]) {
        ("/api/chats/\(id)", children.map { [URLQueryItem(name: "children", value: $0.rawValue)] } ?? [])
    }

    /// The number of a 409 HAS_CHILDREN (`code`, body `children`): `.some(nil)` = HAS_CHILDREN without a readable number
    /// (unknown, never 0); `nil` = another error.
    static func hasChildren(code: String?, children: Double?) -> Int?? {
        guard code == "HAS_CHILDREN" else { return nil }
        guard let n = children, n >= 0, n == n.rounded(), n < 1e9 else { return .some(nil) }
        return .some(Int(n))
    }
}
