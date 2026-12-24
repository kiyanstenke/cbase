import Foundation

/// An agent's message to this chat (agent communication): the THIRD kind under the role `user` (next to the user message
/// and the completion notice, `CompletionNotice.swift`).
///
/// The server stores a message with cause "message" under the role `user` (for the recipient it is the input of a turn)
/// in this form (`server/backend/electron/server/runs/message-marker.js`, `buildMessage`):
///
///     <cbase-message from="<display name>" kind="agent|outer_loop|report" address="<chat:<id>|graph:<startId>|…>"[ state="…"]>
///     <text, XML-escaped (&amp; &lt; &gt; &quot;)>
///     </cbase-message>
///
/// For the human it is a card "Message from <from>" (outer loop: "Outer loop <from>"), not a user bubble, and it closes
/// no question. The timeline build (`buildTimeline`), the stream (`user_message`, `message_injected`) and the queue strip
/// (via `CompletionNotice.queue`) ask HERE. The SAME rule as `readMessage` in web/src/lib/agents-message.ts (rules 1-5 in its
/// header), bound in web/test/agents-message-binding.test.mjs.
/// Computed on UTF-16 (`NSString`) like in JavaScript: `String.hasSuffix("\n")` would see a `\r\n` as ONE character.
/// Imports only Foundation: the binding runs the file on its own.
struct InboundAgentMessage: Hashable, Sendable {
    /// Display name of the sender: data, not translated.
    var from: String
    /// `agent` | `outer_loop` | `report`; an unknown value stays as it came.
    var kind: String
    /// The sender's reply address (`chat:<id>`, `graph:<startId>`, …).
    var address: String
    /// Only on a report of one child chat: what it reported (`done`, `blocked`, …), as it came.
    var state: String? = nil
    /// The text, un-escaped again. Foreign text.
    var text: String

    /// The kind of a delivered report: what child chats reported to their parent.
    static let reportKind = "report"
    static let marker = "<cbase-message"
    private static let end = "</cbase-message>"

    /// Rule 1: the kind: the text STARTS with the marker (compared on UTF-16, like `startsWith`).
    static func isMessage(_ text: String) -> Bool { text.utf16.starts(with: marker.utf16) }

    /// Rule 5: `&lt;` `&gt;` `&quot;` first, `&amp;` last.
    private static func entXml(_ s: String) -> String {
        s.replacingOccurrences(of: "&lt;", with: "<", options: .literal)
            .replacingOccurrences(of: "&gt;", with: ">", options: .literal)
            .replacingOccurrences(of: "&quot;", with: "\"", options: .literal)
            .replacingOccurrences(of: "&amp;", with: "&", options: .literal)
    }

    private static let valuePattern = try! NSRegularExpression(pattern: "([a-z_]+)=\"([^\"]*)\"")

    /// Sender, kind, address and text; `nil` if the text is no message or its head or end is missing.
    static func read(_ text: String) -> InboundAgentMessage? {
        guard isMessage(text) else { return nil }
        let ns = text as NSString
        let start = (marker as NSString).length
        // Rule 2: the head extends to the FIRST `>`.
        let headerEnd = ns.range(of: ">", options: .literal, range: NSRange(location: start, length: ns.length - start)).location
        guard headerEnd != NSNotFound else { return nil }
        let rest = ns.substring(from: headerEnd + 1) as NSString
        // Rule 4: the body up to the LAST end.
        let endAt = rest.range(of: end, options: [.literal, .backwards]).location
        guard endAt != NSNotFound else { return nil }
        // Rule 3: per `name="…"` in the head, the first one counts.
        let header = ns.substring(with: NSRange(location: start, length: headerEnd - start))
        var values: [String: String] = [:]
        for m in valuePattern.matches(in: header, range: NSRange(location: 0, length: (header as NSString).length)) {
            let name = (header as NSString).substring(with: m.range(at: 1))
            if values[name] == nil { values[name] = entXml((header as NSString).substring(with: m.range(at: 2))) }
        }
        var body = rest.substring(to: endAt) as NSString
        if body.length > 0, body.character(at: 0) == 10 { body = body.substring(from: 1) as NSString }
        if body.length > 0, body.character(at: body.length - 1) == 10 { body = body.substring(to: body.length - 1) as NSString }
        let kind = values["kind"] ?? "", state = values["state"] ?? ""
        return InboundAgentMessage(from: values["from"] ?? "", kind: kind, address: values["address"] ?? "",
                                   state: kind == reportKind && !state.isEmpty ? state : nil, text: entXml(body as String))
    }

    /// What the card shows: the parsed message; for a text with the marker whose head or end is missing, a card without
    /// sender showing the raw text (rule 1: never a user bubble). `nil` for any other input. Like `messageCard`.
    static func card(_ text: String) -> InboundAgentMessage? {
        guard isMessage(text) else { return nil }
        return read(text) ?? InboundAgentMessage(from: "", kind: "", address: "", text: text)
    }

    /// The card's heading, already translated. Like `messageHeader` on the web.
    var header: String {
        let outer = kind == "outer_loop"
        if from.isEmpty { return outer ? L("Outer loop") : L("Message from an agent") }
        return outer ? L("Outer loop {name}", ["name": from]) : L("Message from {name}", ["name": from])
    }

    /// A queue entry: the card's heading as a system row (no trash can), `nil` for any other input. Asked by
    /// `CompletionNotice.queue`, BEFORE the completion notice. Like `messageQueue` on the web.
    static func queue(_ text: String) -> String? { card(text)?.header }
}

extension InboundAgentMessage {
    /// The chat behind the reply address `chat:<id>` — the target of the card's jump; `nil` for any other address (graph,
    /// loop …). Like `chatOfAddress` on the web.
    var senderChatId: String? {
        guard address.hasPrefix("chat:") else { return nil }
        let id = String(address.dropFirst("chat:".count))
        return id.isEmpty ? nil : id
    }

    /// A line of a report of several children: its chat (`nil` = a line without an address), what stands before the state word, the word
    /// as it came ("" = none) and the rest. Together the three are the line.
    struct ReportLine: Hashable, Sendable {
        var chatId: String?
        var before = ""
        var state = ""
        var text: String
    }

    // JavaScript's `\s` (`\b` before `chat` likewise written out: there only ASCII letters are part of a word).
    private static let space = "[\\t\\n\\x{0B}\\f\\r\\x{20}\\x{A0}\\x{1680}\\x{2000}-\\x{200A}\\x{2028}\\x{2029}\\x{202F}\\x{205F}\\x{3000}\\x{FEFF}]"
    private static let addressPatterns = [
        "\(space)*\\(chat:([A-Za-z0-9_-]+)\\)", "\(space)*(?<![A-Za-z0-9_])chat:([A-Za-z0-9_-]+)",
    ].map { try! NSRegularExpression(pattern: $0) }
    private static let bullet = try! NSRegularExpression(pattern: "^\(space)*[-*]\(space)+")
    private static let leading = try! NSRegularExpression(pattern: "^\(space)+")
    private static let trailing = try! NSRegularExpression(pattern: "\(space)+\\z")
    private static let stateWord = try! NSRegularExpression(pattern: "^(\(space)*—\(space)*)([a-z_]+)(?=:)")

    /// The lines of a report that several child chats share: it has no reply address of its own, every child stands in a line with its
    /// `chat:<id>`, `- "<title>" (chat:<id>) — <state>: <text>`. `nil` for everything else (another kind, one child, no line with an
    /// address): that stays the plain card. Nothing of the text is lost: a line without an address stays as it is, consecutive ones
    /// together. Like `reportLines` on the web.
    var reportLines: [ReportLine]? {
        guard kind == Self.reportKind, senderChatId == nil else { return nil }
        func without(_ r: NSRegularExpression, _ s: String) -> String {
            r.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: "")
        }
        var lines: [ReportLine] = []
        for line in (text as NSString).components(separatedBy: "\n") {
            let ns = line as NSString, all = NSRange(location: 0, length: ns.length)
            // The address in its brackets first: a title or a text may name another one.
            if let at = Self.addressPatterns.lazy.compactMap({ $0.firstMatch(in: line, range: all) }).first {
                let id = ns.substring(with: at.range(at: 1))
                let title = without(Self.leading, without(Self.bullet, ns.substring(to: at.range.location)))
                let rest = without(Self.trailing, ns.substring(from: at.range.location + at.range.length)) as NSString
                let word = Self.stateWord.firstMatch(in: rest as String, range: NSRange(location: 0, length: rest.length))
                let tail = word.map { rest.substring(from: $0.range.length) } ?? rest as String
                lines.append(ReportLine(
                    chatId: id,
                    before: title + (word.map { rest.substring(with: $0.range(at: 1)) } ?? ""),
                    state: word.map { rest.substring(with: $0.range(at: 2)) } ?? "",
                    text: !title.isEmpty || !without(Self.leading, tail).isEmpty ? tail : id
                ))
            } else if let last = lines.last, last.chatId == nil {
                lines[lines.count - 1].text += "\n" + line
            } else if !without(Self.leading, line).isEmpty {
                lines.append(ReportLine(text: line))
            }
        }
        return lines.contains { $0.chatId != nil } ? lines : nil
    }
}

/// The SENDER's side of agent communication: when this chat's agent writes to another chat (`cbase_agent_send` to
/// `chat:<id>`), the sender's history gets a row `role: "message_out"` whose text is JSON
/// `{ "to": { "chatId", "name" }, "text", "at" }`; live it comes as the SSE event `message_out` with the same object under
/// `card`. A card "Message to <name>" with a jump to the target, never a user bubble, closes no question. The SAME rule as
/// `readMessageOut` in web/src/lib/agents-message.ts (bound in web/test/agents-message-binding.test.mjs):
///   1. Anything that is no JSON object: `nil` (the row shows nothing).
///   2. `text` must be a string, else `nil`. `to.chatId` and `to.name` are strings or empty; `at` a number (not a bool) or 0.
struct OutgoingAgentMessage: Hashable, Sendable {
    /// The target chat's id: the jump. Empty ⇒ no jump.
    var toChatId: String
    /// The target chat's title at send time: data, not translated.
    var toName: String
    /// The text as sent.
    var text: String
    /// When it was sent (ms), 0 if unknown.
    var at: Double

    static let role = "message_out"

    /// The card from the row text (or the re-encoded SSE card); `nil` if it cannot be read.
    static func read(_ json: String) -> OutgoingAgentMessage? {
        guard let data = json.data(using: .utf8),
              let object = (try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])) as? [String: Any],
              let text = object["text"] as? String else { return nil }
        let to = object["to"] as? [String: Any] ?? [:]
        var at: Double = 0
        if let n = object["at"] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite { at = n.doubleValue }
        return OutgoingAgentMessage(toChatId: to["chatId"] as? String ?? "", toName: to["name"] as? String ?? "", text: text, at: at)
    }

    /// The card's heading, already translated. Like `outgoingHeader` on the web.
    var header: String {
        toName.isEmpty ? L("Message to another chat") : L("Message to {name}", ["name": toName])
    }
}
