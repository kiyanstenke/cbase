import SwiftUI

/// The lamp of the lists: it flashes twice and rests while a chat works, burns steadily when there is a new reply, and is out otherwise. As `WorkLamp` on the web.
/// The flashes come from `phaseAnimator` and not from `repeatForever`: that one would catch the place of a row that is laid out anew.
struct WorkLamp: View {
    enum Glow { case works, lit, out }

    var state: Glow
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Light and the seconds until the next one: the shares of the web's 1.5 s.
    private struct Flash: Equatable { var light: Double, after: Double }
    private static let flashes = [Flash(light: 1, after: 1.215), Flash(light: 0.22, after: 0.075), Flash(light: 1, after: 0.135), Flash(light: 0.22, after: 0.075)]

    var body: some View {
        let lamp = Circle().fill(state == .out ? AnyShapeStyle(.secondary) : AnyShapeStyle(.tint)).frame(width: 8, height: 8)
        switch state {
        case .works where !reduceMotion:
            lamp.shadow(color: .accentColor.opacity(0.8), radius: 3)
                .phaseAnimator(Self.flashes) { $0.opacity($1.light) } animation: { .linear(duration: 0.03).delay($0.after) }
        case .out: lamp.opacity(0.35)
        default: lamp.shadow(color: .accentColor.opacity(0.7), radius: 3)
        }
    }
}

/// The sign that a chat works, in the chat itself and while something loads: the mark of cbase, an arc and its block, drawn instead of the picture (`CbaseLogo`). While it `moves` the
/// arc unrolls to a wave with the block riding on it, and rolls up again. The same shapes as on the web (`web/src/components/WorkMark.tsx`, "Signs of work" in globals.css), bound by
/// `web/test/work-mark.test.mjs`. Under Reduce Motion it stands still.
struct WorkMark: View {
    var moves = false
    /// Share of the box the figure takes, in its middle.
    var share: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let grid: CGFloat = 512
    static let stroke: CGFloat = 93
    static let blockRect = CGRect(x: 395, y: 268, width: 83, height: 84)

    /// One pose of the figure: the shape of the arc, where the block is, and how one comes there.
    private struct Pose: Equatable {
        var points: [Double]
        var stroke = WorkMark.stroke
        var x: CGFloat = 0, y: CGFloat = 0
        var takes: Double = 0, waits: Double = 0
    }
    private static let poses = [
        Pose(points: WorkShapes.arc, takes: 0.72),
        Pose(points: WorkShapes.crest, stroke: 84, x: 0, y: -190, takes: 0.6, waits: 0.24),
        Pose(points: WorkShapes.trough, stroke: 84, x: -180, y: -240, takes: 0.48),
        Pose(points: WorkShapes.crest, stroke: 84, x: -361, y: -190, takes: 0.48),
        Pose(points: WorkShapes.trough, stroke: 84, x: -180, y: -240, takes: 0.48),
    ]

    var body: some View {
        GeometryReader { space in
            let e = min(space.size.width, space.size.height) * share / Self.grid
            Group {
                if moves, !reduceMotion {
                    PhaseAnimator(Self.poses) { figure($0, e) } animation: { .timingCurve(0.6, 0, 0.3, 1, duration: $0.takes).delay($0.waits) }
                } else {
                    figure(Pose(points: WorkShapes.arc), e)
                }
            }
            .frame(width: Self.grid * e, height: Self.grid * e)
            .position(x: space.size.width / 2, y: space.size.height / 2)
        }
        .aspectRatio(1, contentMode: .fit)
    }

    private func figure(_ pose: Pose, _ e: CGFloat) -> some View {
        ZStack {
            WorkArc(points: WorkPoints(values: pose.points), stroke: pose.stroke).foregroundStyle(.primary)
            RoundedRectangle(cornerRadius: 12 * e)
                .fill(.tint)
                .frame(width: Self.blockRect.width * e, height: Self.blockRect.height * e)
                .position(x: (Self.blockRect.midX + pose.x) * e, y: (Self.blockRect.midY + pose.y) * e)
        }
    }
}

/// The points of a shape as ONE value that can be animated.
private struct WorkPoints: VectorArithmetic {
    var values: [Double]
    static let zero = WorkPoints(values: [])
    private static func joined(_ a: Self, _ b: Self, _ f: (Double, Double) -> Double) -> Self {
        let n = max(a.values.count, b.values.count)
        return Self(values: (0..<n).map { f($0 < a.values.count ? a.values[$0] : 0, $0 < b.values.count ? b.values[$0] : 0) })
    }
    static func + (a: Self, b: Self) -> Self { joined(a, b, +) }
    static func - (a: Self, b: Self) -> Self { joined(a, b, -) }
    mutating func scale(by factor: Double) { for i in values.indices { values[i] *= factor } }
    var magnitudeSquared: Double { values.reduce(0) { $0 + $1 * $1 } }
}

/// The arc: a beginning and 16 curves. The stroke as a surface, so that it grows with the box.
private struct WorkArc: Shape {
    var points: WorkPoints
    var stroke: CGFloat
    var animatableData: AnimatablePair<WorkPoints, CGFloat> {
        get { AnimatablePair(points, stroke) }
        set { points = newValue.first; stroke = newValue.second }
    }

    func path(in rect: CGRect) -> Path {
        let v = points.values, e = min(rect.width, rect.height) / WorkMark.grid
        guard v.count >= 8 else { return Path() }
        func at(_ i: Int) -> CGPoint { CGPoint(x: v[i] * e, y: v[i + 1] * e) }
        var line = Path()
        line.move(to: at(0))
        for i in stride(from: 2, to: v.count - 5, by: 6) { line.addCurve(to: at(i + 4), control1: at(i), control2: at(i + 2)) }
        return line.strokedPath(StrokeStyle(lineWidth: stroke * e))
    }
}

/// The shapes, number by number those of globals.css.
private enum WorkShapes {
    static let arc: [Double] = [442, 115, 428, 99, 411, 86, 393, 75, 374, 65, 354, 57, 334, 52, 313, 47, 291, 46, 270, 48, 249, 50, 228, 55, 208, 63, 189, 71, 170, 82, 154, 96, 138, 109, 123, 126, 112, 144, 100, 161, 92, 181, 86, 202, 81, 222, 78, 244, 79, 265, 80, 286, 84, 307, 92, 327, 99, 347, 109, 366, 122, 383, 135, 400, 151, 415, 168, 427, 186, 439, 205, 449, 225, 455, 245, 462, 267, 465, 288, 465, 309, 465, 330, 465, 351, 465, 372, 465, 394, 465, 415, 465, 436, 465, 457, 465, 478, 465]
    static let crest: [Double] = [34, 300, 43, 325, 53, 350, 62, 367, 71, 385, 80, 395, 90, 395, 99, 395, 108, 385, 117, 367, 126, 350, 136, 325, 145, 300, 154, 275, 164, 250, 173, 233, 182, 215, 191, 205, 200, 205, 210, 205, 219, 215, 228, 233, 237, 250, 247, 275, 256, 300, 265, 325, 275, 350, 284, 367, 293, 385, 302, 395, 312, 395, 321, 395, 330, 385, 339, 367, 348, 350, 358, 325, 367, 300, 376, 275, 386, 250, 395, 233, 404, 215, 413, 205, 422, 205, 432, 205, 441, 215, 450, 233, 459, 250, 469, 275, 478, 300]
    static let trough: [Double] = [34, 300, 43, 275, 53, 250, 62, 233, 71, 215, 80, 205, 90, 205, 99, 205, 108, 215, 117, 233, 126, 250, 136, 275, 145, 300, 154, 325, 164, 350, 173, 367, 182, 385, 191, 395, 200, 395, 210, 395, 219, 385, 228, 367, 237, 350, 247, 325, 256, 300, 265, 275, 275, 250, 284, 233, 293, 215, 302, 205, 312, 205, 321, 205, 330, 215, 339, 233, 348, 250, 358, 275, 367, 300, 376, 325, 386, 350, 395, 367, 404, 385, 413, 395, 422, 395, 432, 395, 441, 385, 450, 367, 459, 350, 469, 325, 478, 300]
}
