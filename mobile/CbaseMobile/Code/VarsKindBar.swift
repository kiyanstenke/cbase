import SwiftUI

// ── The kind of the category "Credentials" ───────────────────────────────────
// Two kinds under ONE category: the values agents may read (`VarsPane`) and the logins of the vault, which no agent reads (`PlaceLoginsPane`), the
// same pattern as the kinds of the agents (`AgentKindBar.swift`). Fixed under the title of both pages; the state lives in `AppState.varsKind`
// (remembered per workspace). No figure on it.
//
// Identifiers on the button (CbSegments sets them there): `vars-kind-values`, `vars-kind-logins`. Twin: `components/CredentialsTab.tsx` on the web
// (`data-vars-kind`).
struct VarsKindBar: View {
    @EnvironmentObject private var state: AppState

    var body: some View {
        CbSegments(
            options: VarsKind.allCases.map { kind in CbSegment(value: kind, label: Self.label(kind), id: "vars-kind-\(kind.rawValue)") },
            selection: $state.varsKind
        )
        .padding(.horizontal, 14)
        .padding(.bottom, 10)
    }

    /// Exhaustive over the kinds: a new kind without a label does not compile.
    static func label(_ kind: VarsKind) -> String {
        switch kind {
        case .values: return L("Values")
        case .logins: return L("Logins")
        }
    }
}
