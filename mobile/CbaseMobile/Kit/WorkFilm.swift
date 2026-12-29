import SwiftUI
import UIKit

/// The small moving mark as a film. Drawing it anew thirty times a second in the app costs a sixth of a processor core for as long as a chat works; so one round is drawn once,
/// in the colours and at the size of its place, and Core Animation shows the pictures from then on without the app. A round ends exactly where it began.
struct WorkFilm: UIViewRepresentable {
    /// The edge of the mark; the pictures are twice as large, for what swings out.
    var box: CGFloat
    var colors: WorkPicture.Colors
    @Environment(\.displayScale) private var displayScale

    func makeUIView(context: Context) -> WorkFilmView { WorkFilmView() }
    func updateUIView(_ view: WorkFilmView, context: Context) {
        guard box >= 1 else { return }
        view.show(WorkFilmView.Reel(box: Double(box), scale: Double(displayScale), colors: colors))
    }
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: WorkFilmView, context: Context) -> CGSize? { CGSize(width: box * 2, height: box * 2) }
}

final class WorkFilmView: UIView {
    struct Reel: Hashable, Sendable { var box: Double, scale: Double, colors: WorkPicture.Colors }

    static let perSecond = 24.0
    /// The last films; a chat, its list and the loading sign need two at most. One of a line of text is about six megabytes.
    private static var films: [(reel: Reel, pictures: [CGImage])] = []
    private static var making: [Reel: Task<[CGImage], Never>] = [:]

    private var reel: Reel?
    private var pictures: [CGImage] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        layer.contentsGravity = .resizeAspect
        // iOS takes every animation away when the app leaves the front.
        NotificationCenter.default.addObserver(self, selector: #selector(play), name: UIApplication.willEnterForegroundNotification, object: nil)
    }
    required init?(coder: NSCoder) { nil }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        play()
    }

    func show(_ wanted: Reel) {
        guard wanted != reel else { return }
        reel = wanted
        pictures = Self.films.first { $0.reel == wanted }?.pictures ?? []
        layer.contents = pictures.first ?? WorkPicture.image(0, box: wanted.box, scale: wanted.scale, colors: wanted.colors)
        play()
        guard pictures.isEmpty else { return }
        Task { [weak self] in
            let film = await Self.film(wanted)
            guard let self, self.reel == wanted else { return }
            self.pictures = film
            self.play()
        }
    }

    private static func film(_ reel: Reel) async -> [CGImage] {
        let work = making[reel] ?? Task.detached(priority: .utility) {
            (0..<Int((WorkFigure.round * perSecond).rounded())).compactMap { WorkPicture.image(Double($0) / perSecond, box: reel.box, scale: reel.scale, colors: reel.colors) }
        }
        making[reel] = work
        let film = await work.value
        if making.removeValue(forKey: reel) != nil { films = ([(reel, film)] + films.filter { $0.reel != reel }).prefix(2).map { $0 } }
        return film
    }

    @objc private func play() {
        layer.removeAnimation(forKey: "film")
        guard window != nil, pictures.count > 1 else { return }
        let film = CAKeyframeAnimation(keyPath: "contents")
        film.values = pictures
        film.calculationMode = .discrete
        film.duration = WorkFigure.round
        film.repeatCount = .infinity
        film.isRemovedOnCompletion = false
        layer.add(film, forKey: "film")
    }
}

/// One picture of the figure, drawn into a context whose origin is the upper left corner of the canvas (twice the box).
enum WorkPicture {
    struct Rgb: Hashable, Sendable {
        var r: Double, g: Double, b: Double
        func mixed(_ other: Rgb, _ share: Double) -> Rgb { Rgb(r: r + (other.r - r) * share, g: g + (other.g - g) * share, b: b + (other.b - b) * share) }
        var cg: CGColor { CGColor(srgbRed: r, green: g, blue: b, alpha: 1) }
    }
    /// `ink`: the band, `back`: the ground it fades into, `accent`: the block.
    struct Colors: Hashable, Sendable { var ink: Rgb, back: Rgb, accent: Rgb }

    static func image(_ seconds: Double, box: Double, scale: Double, colors: Colors) -> CGImage? {
        let edge = Int((box * 2 * scale).rounded(.up))
        guard let g = CGContext(data: nil, width: edge, height: edge, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        g.translateBy(x: 0, y: CGFloat(edge))
        g.scaleBy(x: scale, y: -scale)
        draw(g, seconds, box: box, fine: false, colors: colors)
        return g.makeImage()
    }

    static func draw(_ g: CGContext, _ seconds: Double, box: Double, fine: Bool, colors: Colors) {
        let rows = WorkFigure.scene(max(0, seconds), box: box, fine: fine)
        g.translateBy(x: box / 2, y: box / 2)
        g.setLineJoin(.round)
        func at(_ i: Int) -> CGPoint { CGPoint(x: rows[i], y: rows[i + 1]) }
        var i = 0
        while i < rows.count {
            let v = i + 1
            switch rows[i] {
            case WorkFigure.cut:
                let n = Int(rows[v + 1])
                g.addLines(between: (0..<n).map { at(v + 2 + 2 * $0) })
                g.setBlendMode(.clear); g.setLineCap(.butt); g.setLineWidth(rows[v]); g.strokePath(); g.setBlendMode(.normal)
                i = v + 2 + 2 * n
            case WorkFigure.band:
                g.move(to: at(v)); g.addLine(to: at(v + 2))
                g.setStrokeColor(colors.ink.mixed(colors.accent, rows[v + 7]).mixed(colors.back, rows[v + 6]).cg)
                g.setLineWidth(rows[v + 4]); g.setLineCap(rows[v + 5] == 1 ? .round : .butt); g.strokePath()
                i = v + 8
            case WorkFigure.spark:
                let r = rows[v + 2]
                g.setAlpha(rows[v + 3]); g.setFillColor(colors.accent.cg)
                g.fillEllipse(in: CGRect(x: rows[v] - r, y: rows[v + 1] - r, width: 2 * r, height: 2 * r)); g.setAlpha(1)
                i = v + 4
            default:
                let light = rows[v + 8]
                g.addLines(between: (0..<4).map { at(v + 2 * $0) }); g.closePath()
                g.setFillColor(colors.accent.mixed(Rgb(r: light, g: light, b: light), rows[v + 9]).cg); g.fillPath()
                i = v + 10
            }
        }
    }
}
