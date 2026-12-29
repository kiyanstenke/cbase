import Foundation

/// The moving sign of work as numbers: the twin of `web/src/lib/work-figure.ts`, where the shapes are described. A time in seconds and the edge of the box give the strokes and
/// faces to be drawn, back to front, as one row of numbers. `web/test/work-mark.test.mjs` compares the two number by number, so this file knows nothing but `Foundation`.
enum WorkFigure {
    static let cut = 1.0, band = 2.0, spark = 3.0, face = 4.0

    private struct Way {
        var shapes: [Int], reach: Double, points: Int, wave: Double, ribbon: (Double, Double, Double), heavier: Double, least: Double, gap: Double
    }
    private static let fine = Way(shapes: [0, 1, 2, 3, 4, 5, 6], reach: 0.52, points: 260, wave: 2.5, ribbon: (3, 4, 5), heavier: 1, least: 1.6, gap: 3)
    private static let small = Way(shapes: [0, 1, 3, 6], reach: 0.45, points: 100, wave: 1.5, ribbon: (1, 2, 2), heavier: 1.7, least: 1.8, gap: 1.6)

    /// The seconds after which the figure is again the mark it began as: of the simple way, and of the one with all shapes.
    static let round = Double(small.shapes.count) * (hold + move), fineRound = Double(fine.shapes.count) * (hold + move)

    private struct Vec { var x: Double, y: Double, z: Double }
    private static let tau = Double.pi * 2, hold = 0.45, move = 1.75, lag = 0.55
    private static let widths = [0.445, 0.17, 0.13, 0.15, 0.075, 0.075, 0.11]
    private static let cube = [Vec(x: -1, y: -1, z: -1), Vec(x: 1, y: -1, z: -1), Vec(x: 1, y: 1, z: -1), Vec(x: -1, y: 1, z: -1),
                               Vec(x: -1, y: -1, z: 1), Vec(x: 1, y: -1, z: 1), Vec(x: 1, y: 1, z: 1), Vec(x: -1, y: 1, z: 1)]
    private static let sides = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]]

    private static func between(_ x: Double) -> Double { min(1, max(0, x)) }
    private static func ease(_ x: Double) -> Double { x < 0.5 ? 16 * pow(x, 5) : 1 - pow(2 - 2 * x, 5) / 2 }
    private static func turned(_ p: Vec, _ a: Double, _ b: Double) -> Vec {
        let c = cos(a), s = sin(a), d = cos(b), e = sin(b), w = p.z * c - p.x * s
        return Vec(x: p.x * c + p.z * s, y: p.y * d - w * e, z: p.y * e + w * d)
    }

    private static func place(_ shape: Int, _ u: Double, _ t: Double, _ w: Way) -> Vec {
        switch shape {
        case 0:
            let arc = 0.8137
            if u >= arc { return Vec(x: (u - arc) / (1 - arc) * 0.909, y: 1, z: 0) }
            let a = (-42.5 - 227.5 * u / arc) * (Double.pi / 180)
            return Vec(x: cos(a), y: sin(a), z: 0)
        case 1:
            let a = u * tau * w.wave - t * 3
            let y = 0.52 * sin(a) * max(0, sin(u * Double.pi)).squareRoot()
            return turned(Vec(x: u * 2.3 - 1.15, y: y, z: 0.35 * cos(a)), 0.35 * sin(t), 0.25)
        case 2:
            let h = between((u - 0.44) / 0.12), far = 1 - 2 * u
            let v = 1 - (far * far + 0.0016).squareRoot()
            let half = Double.pi * h * h * (3 - 2 * h)
            let a = v * tau * 1.75 + half + t * 2.4
            let p = turned(Vec(x: v * 2.3 - 1.15, y: 0.52 * cos(a), z: 0.52 * sin(a)), 0.3 * sin(t * 0.8), 0.15)
            return Vec(x: p.x, y: p.y + (v - 0.5) * 0.5, z: p.z)
        case 3:
            let a = u * tau, k = 0.36
            let x = k * (sin(a) + 2 * sin(2 * a)), y = k * (cos(a) - 2 * cos(2 * a)), z = -k * 1.4 * sin(3 * a)
            return turned(Vec(x: x, y: y, z: z), t * 1.1, 0.4 * sin(t * 0.7))
        case 4:
            let a = u * tau * 2, b = u * tau * 15 + t * 1.6, r = 0.74 + 0.34 * cos(b)
            return turned(Vec(x: r * cos(a), y: r * sin(a), z: 0.34 * sin(b)), 0.7 * sin(t * 0.6), 0.95 + 0.25 * sin(t * 0.9))
        case 5:
            let y = 1.08 * cos(u * Double.pi), r = max(0, 1.1664 - y * y).squareRoot(), a = u * tau * 7 + t * 1.8
            return turned(Vec(x: r * cos(a), y: y, z: r * sin(a)), 0, 0.45 + 0.2 * sin(t))
        default:
            let a = u * tau
            let x = 1.08 * sin(w.ribbon.0 * a + t * 0.8), y = 0.95 * sin(w.ribbon.1 * a), z = 0.7 * cos(w.ribbon.2 * a + t)
            return turned(Vec(x: x, y: y, z: z), 0.5 * sin(t * 0.5), 0.2)
        }
    }

    /// Everything to draw at time `t` in a box of `box` points. What swings out reaches up to half of the box beyond each edge.
    static func scene(_ t: Double, box: Double, fine isFine: Bool) -> [Double] {
        let w = isFine ? fine : small, count = w.points, step = hold + move
        let at = (t / step).truncatingRemainder(dividingBy: Double(w.shapes.count)), i = Int(at), back = i % 2 == 1
        let from = w.shapes[i], to = w.shapes[(i + 1) % w.shapes.count]
        let q = max(0, ((at - Double(i)) * step - hold) / move)
        let home = i == 0 ? 1 - ease(between(q * 1.5)) : i == w.shapes.count - 1 ? ease(between(q * 1.6 - 0.6)) : 0, away = 1 - home
        let R = box * (0.408 * home + w.reach * away), cx = box * (0.5 + 0.0625 * home), cy = box * 0.5
        func seen(_ p: Vec) -> [Double] { let k = R / (1 - p.z * 0.16); return [cx + p.x * k, cy + p.y * k] }

        var points: [Vec] = [], xy: [[Double]] = [], wide: [Double] = [], shade: [Double] = []
        for n in 0...count {
            let u = Double(n) / Double(count), p = ease(between(q * (1 + lag) - lag * (back ? 1 - u : u))), out = sin(p * Double.pi)
            let a = place(from, u, t, w), b = place(to, u, t, w)
            let mid = Vec(x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, z: a.z + (b.z - a.z) * p + 0.5 * out)
            let m = turned(mid, out * (back ? -0.9 : 0.9), out * 0.5), g = 1 + 0.12 * out
            let point = Vec(x: m.x * g, y: m.y * g, z: m.z)
            let thin = widths[from] + (widths[to] - widths[from]) * p
            let width = thin * (1 + (w.heavier - 1) * between((0.445 - thin) / 0.27))
            let near = between(point.z * 0.5 + 0.5), flat = between((thin - 0.17) / 0.2)
            points.append(point); xy.append(seen(point)); shade.append(0.62 * (1 - max(near, flat)))
            wide.append(max(w.least, width * R * (0.62 + 0.55 * near * (1 - flat) + 0.38 * flat)))
        }
        let ride = 0.5 - 0.5 * cos(t * 0.95), run = 5
        var rows: [Double] = [], pieces: [(n: Int, z: Double)] = []
        for n in stride(from: 0, to: count, by: run) { pieces.append((n, (n...(n + run)).reduce(0) { $0 + points[$1].z })) }
        pieces.sort { $0.z != $1.z ? $0.z < $1.z : $0.n < $1.n }
        for (n, _) in pieces {
            if wide[n + 2] < 0.36 * R {
                rows += [cut, wide[n + 2] + w.gap, Double(run + 1)]
                for m in n...(n + run) { rows += xy[m] }
            }
            for m in n..<(n + run) {
                let a = xy[m], b = xy[m + 1], dx = b[0] - a[0], dy = b[1] - a[1]
                let round = Double(min(m, count - 1 - m)) * hypot(dx, dy) > wide[m] * 0.5, o = round ? 0 : 0.35
                let lit = between(1 - abs(Double(m) / Double(count) - ride) * 7) * away
                let before = m > 0 ? o : 0, after = m < count - 1 ? o : 0
                rows += [band, a[0] - dx * before, a[1] - dy * before, b[0] + dx * after, b[1] + dy * after]
                rows += [wide[m], round ? 1 : 0, shade[m], lit * lit]
            }
        }

        let on = points[Int((ride * Double(count) + 0.5).rounded(.down))]
        let c = Vec(x: on.x * away + 0.7105 * home, y: on.y * away + 0.258 * home, z: on.z * away)
        let far = isFine ? 0.12 : 0.2, e = far + (0.2 - far) * home
        if isFine {
            for s in 0..<7 {
                let k = Double(s), a = t * (1.7 + k * 0.21) + k * 2.4, r = (0.24 + 0.05 * Double(s % 3)) * away
                let o = turned(Vec(x: r * cos(a), y: r * sin(a), z: 0), k * 0.9 + t * 0.6, k * 1.7)
                rows += [spark] + seen(Vec(x: c.x + o.x, y: c.y + o.y, z: c.z + o.z)) + [box * 0.009, away * 0.85]
            }
        }
        let corner = cube.map { turned(Vec(x: $0.x * e, y: $0.y * e, z: $0.z * e), t * 2.1 * away, t * 1.5 * away) }
        let depth = sides.map { $0.reduce(0) { $0 + corner[$1].z } }
        let order = sides.indices.sorted { depth[$0] != depth[$1] ? depth[$0] < depth[$1] : $0 < $1 }.suffix(3)
        for (n, k) in order.enumerated() {
            rows.append(face)
            for j in sides[k] { rows += seen(Vec(x: corner[j].x + c.x, y: corner[j].y + c.y, z: corner[j].z * away + c.z)) }
            rows += [n == 2 ? 1 : 0, (n == 2 ? 0.12 : 0.32 - Double(n) * 0.16) * away]
        }
        return rows
    }
}
