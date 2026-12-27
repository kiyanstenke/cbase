import SwiftUI

// The services of the project in the folder a chat works in on a machine: what runs there and where, starting, stopping and the output of each. One
// quiet line until somebody opens it; nothing at all for a project without a start command. What is in the way of a start is said in the words of the
// server; when another copy of the project holds the port, the button that stops it there stands beside them. Twin of web/src/components/machines/
// MachineServices.tsx, with the same words. An address is text here and never a link: "localhost" of this iPhone is another place.
//
// Identifiers: `machine-services`, `machine-service-start|stop|log|data|output|error|stop-there-<id>`.
struct ChatMachineServices: View {
    @ObservedObject var store: MachinesStore
    let chatId: String
    let name: String
    @State private var list: MachineServices?
    @State private var open = false
    /// How high the rows would like to be.
    @State private var height: CGFloat = 0

    var body: some View {
        Group {
            if let list, let instance = list.instance, !list.shown.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    head(list.shown.filter(\.running))
                    if open {
                        // A project with many of them must not push the history away. One list at every height, no `ViewThatFits`: that one builds the
                        // rows anew where they no longer fit, and with them went the output that made them too high.
                        ScrollView { rows(list.shown, instance).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 } }
                            .scrollBounceBehavior(.basedOnSize)
                            .frame(height: min(height, 320))
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .cbHintSurface()
            } else {
                Color.clear.frame(height: 0)
            }
        }
        .task(id: store.dataTick(chatId)) { await read() }
    }
    /// A read that failed claims nothing; the next word of the server asks again.
    private func read() async { do { list = try await store.services(chatId) } catch {} }

    private func head(_ running: [MachineService]) -> some View {
        Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
            HStack(alignment: .top, spacing: 8) {
                CbHintSymbol(systemImage: "server.rack").padding(.top, 1)
                (Text(verbatim: L("Services on {name}", ["name": name])).foregroundColor(CbColor.text)
                    + Text(verbatim: " · \(running.isEmpty ? L("none is running") : running.map(\.title).joined(separator: ", "))").foregroundColor(CbColor.textSecondary))
                    .cbFont(12.5)
                    .multilineTextAlignment(.leading)
                    .lineLimit(open ? nil : 2)
                Spacer(minLength: 0)
                Image(systemName: "chevron.down").font(.symbol(10, weight: .semibold)).foregroundStyle(CbColor.textMuted).rotationEffect(.degrees(open ? 180 : 0)).padding(.top, 3).accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(open ? L("open") : "")
        .accessibilityIdentifier("machine-services")
    }
    private func rows(_ services: [MachineService], _ instance: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(services) { ServiceThere(store: store, chatId: chatId, service: $0, instance: instance, name: name, changed: read) }
        }
        .padding(.leading, CbHintMass.symbolColumn + 8)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct ServiceThere: View {
    let store: MachinesStore
    let chatId: String
    let service: MachineService
    let instance: String
    let name: String
    let changed: () async -> Void
    @State private var busy = false
    @State private var wrong: (text: String, by: MachinePortHolder?)?
    @State private var output: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) { what.fixedSize(); Spacer(minLength: 8); buttons }
                VStack(alignment: .leading, spacing: 5) { what.fixedSize(horizontal: false, vertical: true); buttons }
            }
            if !service.exposed.isEmpty {
                line(L("Everybody in the network of {name} can reach port {ports}.", ["name": name, "ports": service.exposed.map { "\($0.port)" }.joined(separator: ", ")]), .red)
            }
            if let wrong {
                line(wrong.text, .red).accessibilityIdentifier("machine-service-error-\(service.id)")
                if let by = wrong.by {
                    PillButton(title: L("Stop there and start here"), disabled: busy) {
                        run {
                            try await store.stopService(by.serviceId, in: by.instance)
                            try await store.startService(service.id, in: instance)
                        }
                    }
                    .accessibilityIdentifier("machine-service-stop-there-\(service.id)")
                }
            }
            if let output {
                let text = Text(verbatim: output.isEmpty ? L("No output yet.") : output).cbFont(11, design: .monospaced).foregroundStyle(CbColor.textSecondary).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                ViewThatFits(in: .vertical) { text; ScrollView { text }.defaultScrollAnchor(.bottom) }
                    .frame(maxHeight: 140)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("machine-service-output-\(service.id)")
            }
        }
    }
    private var what: some View {
        (Text(verbatim: service.name).foregroundColor(CbColor.text) + Text(verbatim: " \(service.state(on: name))").foregroundColor(CbColor.textSecondary)).cbFont(12.5)
    }
    private var buttons: some View {
        HStack(spacing: 8) {
            if service.hasLog {
                PillButton(title: L("Log"), disabled: busy) { if output != nil { output = nil } else { run { output = try await store.serviceLog(service.id, in: instance) } } }.accessibilityIdentifier("machine-service-log-\(service.id)")
            }
            if service.data, !service.away, service.waits == nil {
                PillButton(title: L("Data …"), disabled: busy) { run { try await store.askData(chatId, service.id) } }.accessibilityIdentifier("machine-service-data-\(service.id)")
            }
            if service.running {
                PillButton(title: L("Stop"), destructive: true, disabled: busy) { run { try await store.stopService(service.id, in: instance) } }.accessibilityIdentifier("machine-service-stop-\(service.id)")
            } else {
                PillButton(title: L("Start"), disabled: busy || service.away || service.waits != nil) { run { try await store.startService(service.id, in: instance) } }.accessibilityIdentifier("machine-service-start-\(service.id)")
            }
        }
    }
    private func line(_ text: String, _ color: Color) -> some View { Text(verbatim: text).cbFont(12.5).foregroundStyle(color).fixedSize(horizontal: false, vertical: true) }

    private func run(_ work: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true
        wrong = nil
        Task {
            do { try await work() } catch is CancellationError {} catch { wrong = (error.localizedDescription, MachinePortHolder(error)) }
            await changed()
            busy = false
        }
    }
}
