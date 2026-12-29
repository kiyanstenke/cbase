import SwiftUI

/// The lamp of the lists: it blinks once a second while a chat works, burns steadily when there is a new reply, and is out otherwise. As `WorkLamp` on the web.
/// The blink comes from `phaseAnimator` and not from `repeatForever`: that one would catch the place of a row that is laid out anew.
struct WorkLamp: View {
    enum Glow { case works, lit, out }

    var state: Glow
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The light, how long it takes to come there and how long the one before holds: the shares of the web's second.
    private struct Glint: Equatable { var light: Double, takes: Double, after: Double }
    private static let blink = [Glint(light: 0.4, takes: 0.2, after: 0.15), Glint(light: 1, takes: 0.15, after: 0.5)]

    var body: some View {
        let lamp = Circle().fill(state == .out ? AnyShapeStyle(.secondary) : AnyShapeStyle(.tint)).frame(width: 8, height: 8)
        switch state {
        case .works where !reduceMotion:
            lamp.phaseAnimator(Self.blink) { $0.opacity($1.light) } animation: { .easeInOut(duration: $0.takes).delay($0.after) }
        case .out: lamp.opacity(0.35)
        default: lamp.shadow(color: .accentColor.opacity(0.7), radius: 3)
        }
    }
}

/// The sign that a chat works, in the chat itself and while something loads: the mark of cbase, an arc and its block. While it `moves` it turns into one shape in space after the
/// other and back (`WorkFigure`, the twin of the web's), in a line of text the simple ones (as a film, `WorkFilm`); at rest, and under Reduce Motion, it is a drawing. Bound by `web/test/work-mark.test.mjs`.
struct WorkMark: View {
    var moves = false
    /// It turns through its shapes one time and stands still from then on; only where it is large.
    var once = false
    /// Share of the box the figure takes, in its middle.
    var share: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.self) private var surroundings
    @State private var began = Date()
    @State private var finished = false

    static let grid: CGFloat = 512
    static let stroke: CGFloat = 93
    static let blockRect = CGRect(x: 395, y: 268, width: 83, height: 84)
    /// From this size on it has all its shapes.
    static let fineFrom: CGFloat = 40

    var body: some View {
        GeometryReader { space in
            let edge = min(space.size.width, space.size.height) * share
            Group {
                if moves, !reduceMotion {
                    if edge < Self.fineFrom {
                        WorkFilm(box: edge, colors: colors)
                    } else {
                        // Drawn as it goes, thirty pictures a second: for the moment something loads, and for one round in an empty chat.
                        TimelineView(.animation(minimumInterval: 1 / 30, paused: finished)) { picture in
                            let seconds = finished ? 0 : picture.date.timeIntervalSince(began), colors = colors
                            Canvas { context, _ in context.withCGContext { WorkPicture.draw($0, seconds, box: Double(edge), fine: true, colors: colors) } }
                        }
                        .frame(width: edge * 2, height: edge * 2)
                        .task {
                            guard once, !finished else { return }
                            try? await Task.sleep(for: .seconds(WorkFigure.fineRound))
                            if !Task.isCancelled { finished = true }
                        }
                    }
                } else {
                    still(edge / Self.grid)
                }
            }
            .position(x: space.size.width / 2, y: space.size.height / 2)
        }
        .aspectRatio(1, contentMode: .fit)
        // For a screen reader it is its box, not the canvas: that one is larger, and the row would seem taller than a line.
        .contentShape(.accessibility, Rectangle())
        .allowsHitTesting(false)
    }

    private func still(_ e: CGFloat) -> some View {
        ZStack {
            WorkArc().stroke(.primary, lineWidth: Self.stroke * e)
            RoundedRectangle(cornerRadius: 12 * e)
                .fill(.tint)
                .frame(width: Self.blockRect.width * e, height: Self.blockRect.height * e)
                .position(x: Self.blockRect.midX * e, y: Self.blockRect.midY * e)
        }
        .frame(width: Self.grid * e, height: Self.grid * e)
    }

    private func rgb(_ color: Color) -> WorkPicture.Rgb {
        let c = color.resolve(in: surroundings)
        return WorkPicture.Rgb(r: Double(c.red), g: Double(c.green), b: Double(c.blue))
    }
    private var colors: WorkPicture.Colors { WorkPicture.Colors(ink: rgb(.primary), back: rgb(CbColor.ground), accent: rgb(.accentColor)) }
}

/// The arc of the mark: a beginning and 16 curves, number by number those of the web's drawing.
private struct WorkArc: Shape {
    static let arc: [Double] = [442, 115, 428, 99, 411, 86, 393, 75, 374, 65, 354, 57, 334, 52, 313, 47, 291, 46, 270, 48, 249, 50, 228, 55, 208, 63, 189, 71, 170, 82, 154, 96, 138, 109, 123, 126, 112, 144, 100, 161, 92, 181, 86, 202, 81, 222, 78, 244, 79, 265, 80, 286, 84, 307, 92, 327, 99, 347, 109, 366, 122, 383, 135, 400, 151, 415, 168, 427, 186, 439, 205, 449, 225, 455, 245, 462, 267, 465, 288, 465, 309, 465, 330, 465, 351, 465, 372, 465, 394, 465, 415, 465, 436, 465, 457, 465, 478, 465]

    func path(in rect: CGRect) -> Path {
        let v = Self.arc, e = min(rect.width, rect.height) / WorkMark.grid
        func at(_ i: Int) -> CGPoint { CGPoint(x: v[i] * e, y: v[i + 1] * e) }
        var line = Path()
        line.move(to: at(0))
        for i in stride(from: 2, to: v.count - 5, by: 6) { line.addCurve(to: at(i + 4), control1: at(i), control2: at(i + 2)) }
        return line
    }
}
