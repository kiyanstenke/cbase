import SwiftUI

// ── Settings → Appearance → Accent colour ───────────────────────────────────────────────────
//
// As on the web (`web/src/components/settings/AccentColorSection.tsx`): eight presets, a custom colour via the system
// ColorPicker and "Reset". The computation lives in `Kit/AccentColor.swift`; it takes effect immediately, without a Save
// button.
//
// The swatches show the accent that actually applies in the CURRENT theme (in dark mode the derived lighter step) — what
// you tap is what you get.

struct AccentColorSection: View {
    @ObservedObject private var accent = AccentStore.shared
    @Environment(\.colorScheme) private var schema

    private func fieldColor(_ hex: String) -> Color {
        let w = AccentColor.values(hex)
        return Color(uiColor: AccentColor.uiColor(hex: schema == .dark ? w.dark : w.light))
    }

    private var current: String { accent.hex ?? AccentColor.standard }

    /// The ColorPicker works on the CHOSEN base tone, not on the derived step — otherwise the colour would drift a bit
    /// lighter on every opening in dark mode.
    private var ownColor: Binding<Color> {
        Binding(
            get: { Color(uiColor: AccentColor.uiColor(hex: current)) },
            set: { fresh in
                if let hex = AccentColor.hex(from: fresh) { accent.set(hex) }
            }
        )
    }

    var body: some View {
        CbSettingGroup(title: L("Accent color")) {
            // The presets: one equal-width column per swatch — one row on every phone width.
            HStack(spacing: 0) {
                ForEach(AccentColor.defaults, id: \.hex) { preset in
                    let on = preset.hex == current
                    Button {
                        accent.set(preset.hex)
                    } label: {
                        Circle()
                            .fill(fieldColor(preset.hex))
                            .frame(width: 28, height: 28)
                            .overlay {
                                if on {
                                    Image(systemName: "checkmark")
                                        .font(.symbol(12, weight: .bold))
                                        .foregroundStyle(.white)
                                }
                            }
                            // Chosen: ring in text colour — an accent edge would be invisible on the accent.
                            .overlay(Circle().stroke(Color.primary, lineWidth: 2).padding(-4).opacity(on ? 1 : 0))
                            .frame(maxWidth: .infinity, minHeight: 40)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L(preset.label))
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityIdentifier("settings-accent-\(preset.hex.dropFirst())")
                }
            }

            ColorPicker(selection: ownColor, supportsOpacity: false) {
                HStack {
                    Text(L("Custom color"))
                        .font(.subheadline.weight(.medium))
                    Spacer(minLength: 8)
                    Text(current)
                        .font(.footnote.monospaced())
                        .foregroundStyle(.secondary)
                }
            }
            .accessibilityIdentifier("settings-accent-own")

            Button(L("Reset")) {
                accent.set(nil)
            }
            .disabled(accent.hex == nil)
            .accessibilityIdentifier("settings-accent-reset")
        }
    }
}
