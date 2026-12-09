import SwiftUI
import UIKit
import CoreText

// The chat's typeface. Chosen under Settings → Appearance; the choice is a device preference like color scheme and text size
// (UserDefaults, no server). It applies to the TEXT of the chat: every history row (`chatFont`, Kit/ChatFont.swift), the
// selectable message text (UIKit, `ChatHighlightableText` in Chat/ChatTextMarker.swift) and the input field (Chat/ChatInput.swift).
// Code stays in the system's monospace font, the rest of the app in the system font.
//
// Fonts iOS ships itself, plus three bundled open fonts (Inter, Geist, Manrope; SIL Open Font License 1.1, the license texts lie
// next to them in Fonts/). "Default" is the system font, character for character: that branch computes exactly as before the
// choice existed.
//
// The size follows the text size in every branch (Kit/TextSize.swift): semantic styles via Apple's curve (`UIFontMetrics`), fixed
// ones via `CbMetric` — the typeface changes the shape of the characters, never their step.

enum ChatTypeface: String, CaseIterable, Identifiable, Sendable {
    case standard
    case rounded
    case inter
    case geist
    case manrope
    case avenir
    case helvetica
    case futura
    case gillSans
    case optima
    case mono
    case charter

    var id: String { rawValue }

    /// The name in the list (translated via `L`).
    var displayLabel: String {
        switch self {
        case .standard: return "Default (SF Pro)"
        case .rounded: return "SF Pro Rounded"
        case .inter: return "Inter"
        case .geist: return "Geist"
        case .manrope: return "Manrope"
        case .avenir: return "Avenir Next"
        case .helvetica: return "Helvetica Neue"
        case .futura: return "Futura"
        case .gillSans: return "Gill Sans"
        case .optima: return "Optima"
        case .mono: return "SF Mono"
        case .charter: return "Charter"
        }
    }

    /// A sentence on the kind of typeface — under the name in the list.
    var germanHint: String {
        switch self {
        case .standard: return "The iOS system font."
        case .rounded: return "The system font with rounded ends, softer and friendlier."
        case .inter: return "Made for screens: neutral, very legible, the font of many modern apps."
        case .geist: return "Crisp and technical, with a precise, modern look."
        case .manrope: return "Modern and slightly rounded, open and friendly."
        case .avenir: return "Open and warm, with plenty of room between the letters."
        case .helvetica: return "The classic, a little more compact than the system font."
        case .futura: return "Geometric and clear, built from circles and straight lines."
        case .gillSans: return "Humanist and friendly, with lively, open letters."
        case .optima: return "Elegant, with strokes that gently flare at the ends."
        case .mono: return "Every character the same width, like in a terminal."
        case .charter: return "A calm reading face with serifs."
        }
    }

    /// The system font in one of its forms — `nil` for an own family.
    var systemDesign: Font.Design? {
        switch self {
        case .standard: return .default
        case .rounded: return .rounded
        case .mono: return .monospaced
        case .avenir, .helvetica, .futura, .gillSans, .optima, .charter, .inter, .geist, .manrope: return nil
        }
    }

    /// The PostScript name of the cut per weight. Explicitly per cut rather than via a weight trait: what a family calls "semibold"
    /// differs in each (DemiBold, Medium, Bold), and a search via the trait silently landed on the regular. Italic is searched by the
    /// caller via `traitItalic` in the same family.
    private func cut(_ weight: UIFont.Weight) -> String? {
        let stage: Int = weight.rawValue >= UIFont.Weight.bold.rawValue ? 3
            : weight.rawValue >= UIFont.Weight.semibold.rawValue ? 2
            : weight.rawValue >= UIFont.Weight.medium.rawValue ? 1 : 0
        switch self {
        case .standard, .rounded, .mono, .inter, .geist, .manrope: return nil
        case .avenir: return ["AvenirNext-Regular", "AvenirNext-Medium", "AvenirNext-DemiBold", "AvenirNext-Bold"][stage]
        case .helvetica: return ["HelveticaNeue", "HelveticaNeue-Medium", "HelveticaNeue-Bold", "HelveticaNeue-Bold"][stage]
        // Futura's lightest upright cut on iOS is "Medium"; it serves as the regular.
        case .futura: return ["Futura-Medium", "Futura-Medium", "Futura-Bold", "Futura-Bold"][stage]
        case .gillSans: return ["GillSans", "GillSans-SemiBold", "GillSans-SemiBold", "GillSans-Bold"][stage]
        case .optima: return ["Optima-Regular", "Optima-Regular", "Optima-Bold", "Optima-Bold"][stage]
        case .charter: return ["Charter-Roman", "Charter-Roman", "Charter-Bold", "Charter-Bold"][stage]
        }
    }

    /// Family name of a bundled variable font (Fonts/<name>.ttf) — `nil` for the fonts iOS ships.
    var bundledFamily: String? {
        switch self {
        case .inter: return "Inter"
        case .geist: return "Geist"
        case .manrope: return "Manrope"
        default: return nil
        }
    }

    /// Registers the bundled fonts for this process, once. Registration at run time instead of `UIAppFonts`: it does not depend on
    /// where the build puts the files in the bundle.
    private static let registerBundled: Void = {
        for name in ["Inter", "Geist", "Manrope"] {
            if let url = Bundle.main.url(forResource: name, withExtension: "ttf") {
                CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            }
        }
    }()

    /// The OpenType axis tags as CoreText wants them (four ASCII bytes as a number).
    private static let weightAxis = 0x7767_6874 // 'wght'
    private static let opticalSizeAxis = 0x6F70_737A // 'opsz'

    /// A bundled variable font at this weight. The weight is ALWAYS set on the axis: the files' default instances are thin (Manrope
    /// starts at 200), and a weight trait does not move a variation axis. Inter also gets its optical size from the point size.
    /// `nil` if the font is not there — the caller stays with the system font.
    private func bundledFont(family: String, size: CGFloat, weight: UIFont.Weight) -> UIFont? {
        _ = Self.registerBundled
        let stage: CGFloat = weight.rawValue >= UIFont.Weight.bold.rawValue ? 700
            : weight.rawValue >= UIFont.Weight.semibold.rawValue ? 600
            : weight.rawValue >= UIFont.Weight.medium.rawValue ? 500 : 400
        var axes: [Int: CGFloat] = [Self.weightAxis: stage]
        if self == .inter { axes[Self.opticalSizeAxis] = min(max(size, 14), 32) }
        let descriptor = UIFontDescriptor(fontAttributes: [
            .family: family,
            UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String): axes,
        ])
        let font = UIFont(descriptor: descriptor, size: size)
        return font.familyName == family ? font : nil
    }

    /// The UIKit font at exactly this size (already scaled — the caller computes the size). If a cut is missing on the device, it
    /// stays with the system font instead of an empty field.
    func uiFont(size: CGFloat, weight: UIFont.Weight) -> UIFont {
        // The ONE fixed UIKit system font of this block: the size here is always the already scaled one (exception in
        // tools/check/ios-font.test.mjs).
        let system = UIFont.systemFont(ofSize: size, weight: weight)
        if self == .rounded, let round = system.fontDescriptor.withDesign(.rounded) {
            return UIFont(descriptor: round, size: size)
        }
        if self == .mono, let mono = system.fontDescriptor.withDesign(.monospaced) {
            return UIFont(descriptor: mono, size: size)
        }
        if let family = bundledFamily {
            return bundledFont(family: family, size: size, weight: weight) ?? system
        }
        guard let name = cut(weight), let own = UIFont(name: name, size: size) else { return system }
        return own
    }

    /// The SwiftUI font of an own family (for the system forms `chatFont` computes as before via `.system(…, design:)`). `size`
    /// is already scaled.
    func font(size: CGFloat, weight: Font.Weight?) -> Font {
        Font(uiFont(size: size, weight: Self.uiWeight(weight)) as CTFont)
    }

    /// SwiftUI's weight in UIKit's — `nil` is regular.
    static func uiWeight(_ weight: Font.Weight?) -> UIFont.Weight {
        switch weight {
        case .some(.ultraLight): return .ultraLight
        case .some(.thin): return .thin
        case .some(.light): return .light
        case .some(.medium): return .medium
        case .some(.semibold): return .semibold
        case .some(.bold): return .bold
        case .some(.heavy): return .heavy
        case .some(.black): return .black
        default: return .regular
        }
    }
}

/// The choice on this device. No environment value: the history hangs in UIKit cells (`ChatTimelineStage`), and the root's
/// environment value would not reach them — whoever needs the font observes this store directly.
@MainActor
final class ChatTypefaceStore: ObservableObject {
    static let shared = ChatTypefaceStore()
    private static let key = "cbase.mobile.chat-typeface"

    @Published var choice: ChatTypeface {
        didSet { UserDefaults.standard.set(choice.rawValue, forKey: Self.key) }
    }

    private init() {
        choice = UserDefaults.standard.string(forKey: Self.key).flatMap(ChatTypeface.init(rawValue:)) ?? .standard
    }
}
