import SwiftUI

// The question before a service of a project first starts on a machine: with the data of the server, or empty. Always a person answers it, also when
// an agent asked for the start, which waits until then. What cannot be copied is named before. Twin of web/src/components/machines/MachineData.tsx, with
// the same words and the same rules (Models/MachineRules.swift `dataFirst`, `dataChoices`).
//
// WHAT IS THERE STAYS until somebody replaces it here: then the card names what is deleted, the button says it, and an empty replacement asks once
// more.
//
// Identifiers: `machine-data`, `machine-data-running`, `machine-data-way-<id>`, `machine-data-lost`, `machine-data-users`, `machine-data-copy|empty|start|cancel`.
struct ChatMachineData: View {
    @ObservedObject var store: MachinesStore
    let chatId: String
    let name: String
    @State private var data: MachineData?
    @State private var chosen: [String: MachineRules.DataWay] = [:]
    @State private var busy = false
    @State private var error = ""
    /// To be replaced with nothing: named and asked once more.
    @State private var gone: (names: String, ways: [String: MachineRules.DataWay])?

    var body: some View {
        Group {
            if let data, data.waits || data.running {
                card(data)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 9)
                    .cbHintSurface()
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier(data.running ? "machine-data-running" : "machine-data")
            } else {
                Color.clear.frame(height: 0)
            }
        }
        // Nothing is claimed after a failed read; the next word of the server asks again.
        .task(id: store.dataTick(chatId)) { await read() }
        .confirmationDialog(L("Replace it with an empty one?"), isPresented: Binding(get: { gone != nil }, set: { if !$0 { gone = nil } }), titleVisibility: .visible, presenting: gone) { asked in
            Button(L("Delete and start empty"), role: .destructive) { start(asked.ways, sure: true) }
        } message: { asked in
            Text(L("The data of {db} on {name} is deleted, and nothing takes its place.", ["db": asked.names, "name": name]))
        }
    }
    private func read() async { do { data = try await store.data(chatId) } catch {} }

    /// A choice made while it was not there yet says nothing about what is there now.
    private func slot(_ s: MachineDataService) -> String { "\(s.id) \(s.there)" }
    private func names(_ list: [MachineDataService]) -> String { list.map(\.name).joined(separator: ", ") }
    private func size(_ list: [MachineDataService]) -> String? { list.isEmpty || list.contains { $0.bytes == nil } ? nil : formatBytes(list.reduce(0) { $0 + ($1.bytes ?? 0) }) }
    private func copyText(_ list: [MachineDataService]) -> String { size(list).map { L("Copy {size} from the server", ["size": $0]) } ?? L("Copy from the server") }

    @ViewBuilder
    private func card(_ data: MachineData) -> some View {
        if data.running {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) { ProgressView().controlSize(.small); line(L("Data is copied to {name} …", ["name": name])); Spacer(minLength: 0) }
                if !error.isEmpty { line(error, color: .red).accessibilityIdentifier("machine-data-error") }
                cancel.disabled(busy)
            }
        } else {
            let first = MachineRules.dataFirst(data.services)
            let ways = Dictionary(uniqueKeysWithValues: data.services.map { ($0.id, chosen[slot($0)] ?? first[$0.id] ?? .empty) })
            let bases = data.services.filter { $0.copies == "dump" }, others = data.services.filter { $0.copies != "dump" }
            let single = bases.count == 1 && !bases[0].there ? bases[0] : nil
            let users = bases.filter { ways[$0.id] == .copy || single != nil }.flatMap { $0.roles ?? [] }.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
            let lost = bases.filter { $0.there && ways[$0.id] != .keep }, copied = bases.filter { ways[$0.id] == .copy }
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top, spacing: 8) {
                    CbHintSymbol(systemImage: "cylinder.split.1x2").padding(.top, 1)
                    VStack(alignment: .leading, spacing: 4) {
                        line(single.map { L("Data for {name}: {what}", ["name": name, "what": $0.name]) } ?? L("Data for {name}", ["name": name]), .medium)
                        if single == nil { ForEach(bases) { way($0, ways[$0.id] ?? .empty) } }
                        ForEach(others) { s in line(s.there ? L("{db} is there already and stays.", ["db": s.name]) : L("{db} is not copied and starts empty.", ["db": s.name]), color: CbColor.textSecondary) }
                        if !lost.isEmpty { line(L("The data of {db} on {name} is deleted. It cannot be brought back.", ["db": names(lost), "name": name]), color: .red).accessibilityIdentifier("machine-data-lost") }
                        if !users.isEmpty { line(L("These database users come along without their passwords and rights: {names}", ["names": users.joined(separator: ", ")]), color: CbColor.textSecondary).accessibilityIdentifier("machine-data-users") }
                        line(L("Data changed on {name} does not come back.", ["name": name]), color: CbColor.textSecondary)
                        let wrong = error.isEmpty ? data.error : error
                        if !wrong.isEmpty { line(wrong, color: .red).accessibilityIdentifier("machine-data-error") }
                    }
                    Spacer(minLength: 0)
                }
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { buttons(data, first, ways, single, lost, copied) }
                    VStack(alignment: .leading, spacing: 8) { buttons(data, first, ways, single, lost, copied) }
                }
                .disabled(busy)
                .padding(.leading, CbHintMass.symbolColumn + 8)
            }
        }
    }
    private func line(_ text: String, _ weight: Font.Weight = .regular, color: Color = CbColor.text) -> some View {
        Text(verbatim: text).cbFont(12.5, weight: weight).foregroundStyle(color).fixedSize(horizontal: false, vertical: true)
    }
    private func way(_ s: MachineDataService, _ now: MachineRules.DataWay) -> some View {
        HStack(spacing: 8) {
            line(s.name)
            Spacer(minLength: 4)
            // Not the picker's own button: that one writes in the size of the body, three lines high in this card.
            Menu {
                Picker(s.name, selection: Binding(get: { now }, set: { chosen[slot(s)] = $0 })) {
                    ForEach(s.there ? [MachineRules.DataWay.keep, .copy, .empty] : [.copy, .empty], id: \.self) { Text(word($0, s)).tag($0) }
                }
                .pickerStyle(.inline)
            } label: {
                HStack(spacing: 4) {
                    Text(word(now, s)).multilineTextAlignment(.trailing)
                    Image(systemName: "chevron.up.chevron.down").imageScale(.small).accessibilityHidden(true)
                }
                .cbFont(13)
                .foregroundStyle(.tint)
                .frame(minHeight: 32)
                .contentShape(Rectangle())
            }
            .disabled(busy)
            .accessibilityIdentifier("machine-data-way-\(s.id)")
        }
    }
    private func word(_ way: MachineRules.DataWay, _ s: MachineDataService) -> String {
        switch way {
        case .keep: L("stays as it is there")
        case .copy: s.there ? s.bytes.map { L("Replace it with {size} from the server", ["size": formatBytes($0)]) } ?? L("Replace it from the server") : copyText([s])
        case .empty: s.there ? L("Replace it with an empty one") : L("Start empty")
        }
    }
    @ViewBuilder
    private func buttons(_ data: MachineData, _ first: [String: MachineRules.DataWay], _ ways: [String: MachineRules.DataWay], _ single: MachineDataService?, _ lost: [MachineDataService], _ copied: [MachineDataService]) -> some View {
        if let single {
            PillButton(title: copyText([single]), prominent: true) { start(first.merging([single.id: .copy]) { $1 }) }.accessibilityIdentifier("machine-data-copy")
            PillButton(title: L("Start empty")) { start(first.merging([single.id: .empty]) { $1 }) }.accessibilityIdentifier("machine-data-empty")
        } else {
            PillButton(title: !lost.isEmpty ? L("Replace {db} and start", ["db": names(lost)]) : copied.isEmpty ? L("Start") : size(copied).map { L("Copy {size} and start", ["size": $0]) } ?? L("Copy and start"), prominent: true) { start(ways) }
                .accessibilityIdentifier("machine-data-start")
        }
        cancel
    }
    private var cancel: some View { PillButton(title: L("Cancel")) { send(MachineDataBody(services: [], cancel: true)) }.accessibilityIdentifier("machine-data-cancel") }

    private func start(_ ways: [String: MachineRules.DataWay], sure: Bool = false) {
        guard let data else { return }
        let empty = data.services.filter { $0.there && ways[$0.id] == .empty }
        if !empty.isEmpty, !sure { gone = (names(empty), ways); return }
        send(MachineDataBody(services: MachineRules.dataChoices(data.services, ways)))
    }
    private func send(_ body: MachineDataBody) {
        guard !busy else { return }
        busy = true
        Task {
            error = await machineReason { try await store.chooseData(chatId, body) }
            if error.isEmpty { chosen = [:] }
            await read()
            busy = false
        }
    }
}
