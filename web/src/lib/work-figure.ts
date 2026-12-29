// The moving sign of work as numbers: the mark of cbase, one band and a block, that turns into a wave, a double helix, a knot, a wound ring, a globe and a ribbon in space, and
// into itself again. The block rides along the band as a cube, with a few sparks around it.
//
// PURE: a time in seconds and the edge of the box give the strokes and faces to be drawn, back to front, as one row of numbers. components/WorkMark.tsx draws them on the web and
// Kit/WorkMark.swift in the iOS app from its own twin of this file (Kit/WorkFigure.swift); web/test/work-mark.test.mjs compares the two number by number.
//
// A LARGE sign (`fine`) goes through all seven shapes. In a line of text it is 20 px wide: there only the four that can be told apart at that size, with fewer turns and a
// stroke of its own least width; the others would be a ball of wool.

type Vec = [number, number, number];
type Way = { shapes: number[]; reach: number; points: number; wave: number; ribbon: [number, number, number]; heavier: number; least: number; gap: number };
export const FINE: Way = { shapes: [0, 1, 2, 3, 4, 5, 6], reach: 0.52, points: 260, wave: 2.5, ribbon: [3, 4, 5], heavier: 1, least: 1.6, gap: 3 };
export const SMALL: Way = { shapes: [0, 1, 3, 6], reach: 0.45, points: 100, wave: 1.5, ribbon: [1, 2, 2], heavier: 1.7, least: 1.8, gap: 1.6 };

/** What a row of numbers begins with. Lengths in px from the upper left corner of the box; a share lies between 0 and 1. */
export const CUT = 1; // width, count, x y …: taken out of what lies behind, so that a crossing shows which band is in front
export const BAND = 2; // x1 y1 x2 y2, width, round ends (0 or 1), share of the background, share of the accent
export const SPARK = 3; // x y, radius, opacity
export const FACE = 4; // x y four times, towards white (1) or black (0), share of it

const TAU = Math.PI * 2, HOLD = 0.45, MOVE = 1.75, LAG = 0.55;
const between = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => (x < 0.5 ? 16 * x ** 5 : 1 - (2 - 2 * x) ** 5 / 2);
function turned([x, y, z]: Vec, a: number, b: number): Vec {
  const c = Math.cos(a), s = Math.sin(a), d = Math.cos(b), e = Math.sin(b), w = z * c - x * s;
  return [x * c + z * s, y * d - w * e, y * e + w * d];
}

/** The place of point `u` (0 to 1 along the band) of a shape at time `t`, in radii of the mark. The first is the mark itself: an arc and its foot. */
const SHAPES: { width: number; at: (u: number, t: number, w: Way) => Vec }[] = [
  { width: 0.445, at: (u) => {
    const arc = 0.8137, a = (-42.5 - (227.5 * u) / arc) * (Math.PI / 180);
    return u < arc ? [Math.cos(a), Math.sin(a), 0] : [((u - arc) / (1 - arc)) * 0.909, 1, 0];
  } },
  { width: 0.17, at: (u, t, w) => {
    const a = u * TAU * w.wave - t * 3;
    return turned([u * 2.3 - 1.15, 0.52 * Math.sin(a) * Math.sqrt(Math.max(0, Math.sin(u * Math.PI))), 0.35 * Math.cos(a)], 0.35 * Math.sin(t), 0.25);
  } },
  { width: 0.13, at: (u, t) => {
    // One band there and back; half a turn at the far end makes its way back the second strand.
    const h = between((u - 0.44) / 0.12), v = 1 - Math.sqrt((1 - 2 * u) ** 2 + 0.0016), a = v * TAU * 1.75 + Math.PI * h * h * (3 - 2 * h) + t * 2.4;
    const p = turned([v * 2.3 - 1.15, 0.52 * Math.cos(a), 0.52 * Math.sin(a)], 0.3 * Math.sin(t * 0.8), 0.15);
    return [p[0], p[1] + (v - 0.5) * 0.5, p[2]];
  } },
  { width: 0.15, at: (u, t) => {
    const a = u * TAU, k = 0.36;
    return turned([k * (Math.sin(a) + 2 * Math.sin(2 * a)), k * (Math.cos(a) - 2 * Math.cos(2 * a)), -k * 1.4 * Math.sin(3 * a)], t * 1.1, 0.4 * Math.sin(t * 0.7));
  } },
  { width: 0.075, at: (u, t) => {
    const a = u * TAU * 2, b = u * TAU * 15 + t * 1.6, r = 0.74 + 0.34 * Math.cos(b);
    return turned([r * Math.cos(a), r * Math.sin(a), 0.34 * Math.sin(b)], 0.7 * Math.sin(t * 0.6), 0.95 + 0.25 * Math.sin(t * 0.9));
  } },
  { width: 0.075, at: (u, t) => {
    const y = 1.08 * Math.cos(u * Math.PI), r = Math.sqrt(Math.max(0, 1.1664 - y * y)), a = u * TAU * 7 + t * 1.8;
    return turned([r * Math.cos(a), y, r * Math.sin(a)], 0, 0.45 + 0.2 * Math.sin(t));
  } },
  { width: 0.11, at: (u, t, w) => {
    const a = u * TAU, [x, y, z] = w.ribbon;
    return turned([1.08 * Math.sin(x * a + t * 0.8), 0.95 * Math.sin(y * a), 0.7 * Math.cos(z * a + t)], 0.5 * Math.sin(t * 0.5), 0.2);
  } },
];

const CUBE: Vec[] = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
const SIDES = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]];

/** Everything to draw at time `t` in a box of `box` px. What swings out reaches up to half of the box beyond each edge. */
export function workScene(t: number, box: number, fine: boolean): number[] {
  const w = fine ? FINE : SMALL, N = w.points, step = HOLD + MOVE, at = (t / step) % w.shapes.length, i = Math.floor(at), back = i % 2 === 1;
  const from = SHAPES[w.shapes[i]], to = SHAPES[w.shapes[(i + 1) % w.shapes.length]], q = Math.max(0, ((at - i) * step - HOLD) / MOVE);
  // How far it is the mark: 1 there, 0 as soon as it is a shape in space. The mark stands where the logo has it, the others in the middle and larger.
  const home = i === 0 ? 1 - ease(between(q * 1.5)) : i === w.shapes.length - 1 ? ease(between(q * 1.6 - 0.6)) : 0, away = 1 - home;
  const R = box * (0.408 * home + w.reach * away), cx = box * (0.5 + 0.0625 * home), cy = box * 0.5;
  const seen = ([x, y, z]: Vec): [number, number] => { const k = R / (1 - z * 0.16); return [cx + x * k, cy + y * k]; };

  // The band. The change runs along it, once from the one end and once from the other, and what is changing swings out into space.
  const band: Vec[] = [], xy: [number, number][] = [], wide: number[] = [], shade: number[] = [];
  for (let n = 0; n <= N; n++) {
    const u = n / N, p = ease(between(q * (1 + LAG) - LAG * (back ? 1 - u : u))), out = Math.sin(p * Math.PI), a = from.at(u, t, w), b = to.at(u, t, w);
    const m = turned([a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p, a[2] + (b[2] - a[2]) * p + 0.5 * out], out * (back ? -0.9 : 0.9), out * 0.5), g = 1 + 0.12 * out;
    const point: Vec = [m[0] * g, m[1] * g, m[2]], thin = from.width + (to.width - from.width) * p, width = thin * (1 + (w.heavier - 1) * between((0.445 - thin) / 0.27)), near = between(point[2] * 0.5 + 0.5), flat = between((thin - 0.17) / 0.2);
    band.push(point); xy.push(seen(point)); shade.push(0.62 * (1 - Math.max(near, flat)));
    wide.push(Math.max(w.least, width * R * (0.62 + 0.55 * near * (1 - flat) + 0.38 * flat)));
  }
  const ride = 0.5 - 0.5 * Math.cos(t * 0.95), rows: number[] = [], pieces: [number, number][] = [], RUN = 5;
  for (let n = 0; n < N; n += RUN) { let z = 0; for (let m = n; m <= n + RUN; m++) z += band[m][2]; pieces.push([n, z]); }
  pieces.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  for (const [n] of pieces) {
    if (wide[n + 2] < 0.36 * R) { rows.push(CUT, wide[n + 2] + w.gap, RUN + 1); for (let m = n; m <= n + RUN; m++) rows.push(xy[m][0], xy[m][1]); }
    for (let m = n; m < n + RUN; m++) {
      const [x1, y1] = xy[m], [x2, y2] = xy[m + 1], dx = x2 - x1, dy = y2 - y1;
      // Round ends hide the joints; near the two ends of the band they would reach beyond it, there the pieces overlap instead.
      const round = Math.min(m, N - 1 - m) * Math.hypot(dx, dy) > wide[m] * 0.5, o = round ? 0 : 0.35, lit = between(1 - Math.abs(m / N - ride) * 7) * away;
      rows.push(BAND, x1 - (m ? dx * o : 0), y1 - (m ? dy * o : 0), x2 + (m < N - 1 ? dx * o : 0), y2 + (m < N - 1 ? dy * o : 0), wide[m], round ? 1 : 0, shade[m], lit * lit);
    }
  }

  // The block: in its place in the mark, a turning cube anywhere else.
  const on = band[Math.round(ride * N)], c: Vec = [on[0] * away + 0.7105 * home, on[1] * away + 0.258 * home, on[2] * away], far = fine ? 0.12 : 0.2, e = far + (0.2 - far) * home;
  if (fine) for (let s = 0; s < 7; s++) {
    const a = t * (1.7 + s * 0.21) + s * 2.4, r = (0.24 + 0.05 * (s % 3)) * away, o = turned([r * Math.cos(a), r * Math.sin(a), 0], s * 0.9 + t * 0.6, s * 1.7);
    rows.push(SPARK, ...seen([c[0] + o[0], c[1] + o[1], c[2] + o[2]]), box * 0.009, away * 0.85);
  }
  const corner = CUBE.map((k) => turned([k[0] * e, k[1] * e, k[2] * e], t * 2.1 * away, t * 1.5 * away));
  const sides = SIDES.map((f, k): [number, number] => [k, f.reduce((sum, j) => sum + corner[j][2], 0)]).sort((a, b) => a[1] - b[1] || a[0] - b[0]).slice(3);
  sides.forEach(([k], n) => {
    rows.push(FACE); for (const j of SIDES[k]) rows.push(...seen([corner[j][0] + c[0], corner[j][1] + c[1], corner[j][2] * away + c[2]]));
    rows.push(n === 2 ? 1 : 0, (n === 2 ? 0.12 : 0.32 - n * 0.16) * away);
  });
  return rows;
}
