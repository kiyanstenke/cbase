import SwiftUI

// Below the logins of a workspace or a project (PlaceLoginsPane): the websites whose sign-in somebody took over from a browser of their own (Models/ImportedSites.swift), and taking one out again. No vault is
// needed for it. Identifiers: `imported-<site>` on the row, `imported-remove-<site>` on its button, `imported-remove-ok`.
struct ImportedSitesSection: View {
    let client: APIClient
    let place: VaultScope
    /// Another number: read again.
    let again: Int
    @State private var reading: ImportedSites.Reading = .loading
    @State private var asked: String?
    @State private var running: String?
    @State private var error = ""
    /// Taken out, and an agent is still working with it.
    @State private var waits: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            switch reading {
            case .loading, .none: EmptyView()
            case .failed(let text):
                header
                CbUnread(reason: text) { await load() }.padding(.horizontal, 8)
            case .there(let list):
                header
                CbSummary(parts: [place.kind == .project ? L("Sign-ins taken over from a browser of yours. What was imported for the workspace counts here as well.")
                    : L("Sign-ins taken over from a browser of yours. They count in all projects of this workspace.")])
                InlineError(message: error).padding(.horizontal, 8)
                if list.sites.isEmpty { CbTileEmpty(symbol: "globe", text: L("None yet. The Mac app can take sign-ins over from Chrome, Edge or Brave."), identifier: "imported-none") }
                ForEach(list.sites) { row($0) }
                if let waits { note(L("Where an agent is working in a browser right now, {site} goes as soon as it is done.", ["site": waits]), "imported-waits") }
                if list.crowded { note(L("More is kept for this place than a browser holds. What was used least recently stays out of it."), "imported-crowded") }
            }
        }
        .task(id: again) { await load() }
        .confirmationDialog(L("Remove {site}?", ["site": asked ?? ""]), isPresented: Binding(get: { asked != nil }, set: { if !$0 { asked = nil } }), titleVisibility: .visible, presenting: asked) { site in
            Button(L("Remove"), role: .destructive) { Task { await remove(site) } }.accessibilityIdentifier("imported-remove-ok")
            Button(L("Cancel"), role: .cancel) {}
        } message: { site in
            Text(verbatim: "\(L("The agents here are then signed out there, and so is the browser of the Mac app that took it over.")) \(L("To be safe, also sign out on {site} itself.", ["site": site]))")
        }
    }

    private var header: some View {
        CbTileHeader(symbol: "square.and.arrow.down", title: L("Imported websites"), margin: true).accessibilityIdentifier("imported-sites").padding(.top, 14)
    }

    private func note(_ text: String, _ identifier: String) -> some View {
        Text(text).cbFont(13).foregroundStyle(CbColor.textMuted).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 14).padding(.vertical, 6).accessibilityIdentifier(identifier)
    }

    private func row(_ site: ImportedSite) -> some View {
        HStack(spacing: 0) {
            CbTileRow(symbol: "globe", situation: .on, title: site.site,
                      shortLine: Text(verbatim: [site.source, site.device ?? "", site.at?.formatted(date: .abbreviated, time: .omitted) ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))) {}
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("imported-\(site.site)")
            Button { asked = site.site } label: {
                Image(systemName: "minus.circle").font(.symbol(17)).foregroundStyle(CbColor.textMuted).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(running != nil)
            .accessibilityLabel(L("Remove {site}?", ["site": site.site]))
            .accessibilityIdentifier("imported-remove-\(site.site)")
        }
    }

    private func load() async {
        do { reading = try await ImportedSites.load(client, place) } catch is CancellationError {} catch { reading = .failed(vaultErrorText(error)) }
    }

    private func remove(_ site: String) async {
        guard running == nil else { return }
        running = site
        error = ""
        waits = nil
        do { if try await ImportedSites.remove(client, place, site) { waits = site } } catch is CancellationError {} catch { self.error = vaultErrorText(error) }
        await load()
        running = nil
    }
}
