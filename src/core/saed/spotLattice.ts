/*
 * The two-dimensional lattice behind a spot pattern.
 *
 * The spots of one crystal lie at p = c + m·g₁ + n·g₂ with whole numbers m and n, c the position of
 * the direct beam. Some spots do not belong: a second crystal, dust, noise. The lattice is
 * searched as the hypothesis that best explains where the spots are.
 *
 * Candidates. The differences between spots of a lattice are lattice vectors too, and the short
 * ones repeat many times, so all differences between the brightest spots are grouped and the most
 * frequent groups are paired into trial bases. This does not depend on the centre given.
 *
 * Score. Under a lattice, a spot falls near one of its nodes, with a Gaussian error σ in each
 * direction; otherwise it could be anywhere. With one node per cell of area D = |g₁ × g₂|, the
 * log of the ratio of the two probability densities is
 *   ln(D / 2πσ²) − r² / 2σ²,      r the distance to the nearest node,
 * and a lattice scores the sum over the spots for which this is positive. A lattice twice as fine
 * explains the same spots with a smaller D and scores less; one twice as coarse leaves half of the
 * spots out. Spots that do not belong simply add nothing. σ grows with the distance R from the
 * centre, σ² = σ₀² + (0.003 R)², since lens distortions do.
 *
 * Weak spots halfway. A crystal can have a few weak spots at halves or thirds of a strong lattice
 * (an ordered superstructure, or F nearly 0 for most of them), too few to win the comparison above.
 * So of the spots the best lattice leaves out, those at the nodes of one two or three times as fine
 * are counted; when at least two are there, and so many would be there by accident with a
 * probability below 10⁻³ (binomial), the finer lattice is taken.
 *
 * Refinement. g₁, g₂ and c are fitted to the explained spots by linear least squares, weighted by
 * 1/σ², from the centre outwards, so a small error of the first basis cannot give far spots the
 * wrong indices. The basis is then reduced (Lagrange–Gauss) to its two shortest vectors.
 *
 * Coordinates of vectors: x to the right and y UP, as the pattern is seen, with g₂ counterclockwise
 * from g₁. Positions (spots and centre) are image coordinates, with y down.
 */

import { solve } from '../math/linear';
import type { CentrePoint } from './centre';

export type Vec2 = [number, number];

export interface LatticeSpot {
  /** Whole-number coordinates in the basis (a, b). */
  m: number;
  n: number;
  /** Distance from the fitted node, pixels. */
  residual: number;
}

export interface SpotLattice {
  /** Fitted position of the direct beam, image coordinates. */
  centre: CentrePoint;
  /** Reduced basis, pixels, x right and y up; a is the shorter, b is counterclockwise from a. */
  a: Vec2;
  b: Vec2;
  lengthA: number;
  lengthB: number;
  /** Angle from a to b, degrees, between 60 and 120. */
  angle: number;
  /** One entry per spot, in order; null for a spot the lattice does not explain. */
  spots: (LatticeSpot | null)[];
  explained: number;
  /** Root-mean-square distance of the explained spots from their nodes, pixels. */
  rms: number;
  /** Distance of the fitted centre from the one given, pixels. */
  shift: number;
}

export interface LatticeOptions {
  /** Position error σ₀ of a spot near the centre, pixels. */
  sigma?: number;
  /** Lattice vectors shorter than this (pixels) are not considered. */
  minLength?: number;
}

/** Error of spot positions that grows with the distance from the centre (lens distortion). */
const RADIAL_SIGMA = 0.003;
/** A node farther than this many σ from a spot does not explain it. */
const MAX_SIGMAS = 3.5;
/** Spots used to build trial bases. */
const MAX_SOURCE = 60;
/** Most frequent difference vectors that are paired. */
const MAX_VECTORS = 18;
/** Largest score a shifted centre can cost: many spots may overrule a wrong centre. */
const MAX_SHIFT_COST = 12;

export const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
export const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
export const norm = (a: Vec2) => Math.hypot(a[0], a[1]);

/**
 * The two shortest vectors of the lattice of a and b (Lagrange–Gauss reduction), the shorter
 * first, the second counterclockwise from it, at 60° to 120°.
 */
export function reduceBasis(a: Vec2, b: Vec2): [Vec2, Vec2] {
  let u: Vec2 = [...a];
  let v: Vec2 = [...b];
  if (norm(u) > norm(v)) [u, v] = [v, u];
  for (let i = 0; i < 100; i++) {
    const k = Math.round(dot(u, v) / dot(u, u));
    v = [v[0] - k * u[0], v[1] - k * u[1]];
    if (norm(v) >= norm(u) - 1e-9) break;
    [u, v] = [v, u];
  }
  if (cross(u, v) < 0) v = [-v[0], -v[1]];
  // Of the two directions of a, the one that points right (or straight up).
  if (u[0] < -1e-9 || (Math.abs(u[0]) <= 1e-9 && u[1] < 0)) {
    u = [-u[0], -u[1]];
    v = [-v[0], -v[1]];
  }
  return [u, v];
}

/** Groups of nearly equal difference vectors, the most frequent first. */
function differenceVectors(points: readonly Vec2[], tolerance: number, minLength: number): Vec2[] {
  const all: Vec2[] = [];
  const add = (x: number, y: number) => {
    if (Math.hypot(x, y) < minLength) return;
    all.push(x < 0 || (x === 0 && y < 0) ? [-x, -y] : [x, y]);
  };
  points.forEach((p, i) => {
    add(p[0], p[1]);
    for (let j = 0; j < i; j++) {
      const q = points[j] as Vec2;
      add(p[0] - q[0], p[1] - q[1]);
    }
  });
  all.sort((p, q) => norm(p) - norm(q));
  const groups: { x: number; y: number; count: number }[] = [];
  for (const v of all) {
    let best: (typeof groups)[number] | null = null;
    let nearest = tolerance;
    for (const g of groups) {
      const d = Math.min(
        Math.hypot(g.x - v[0], g.y - v[1]),
        // A nearly vertical vector may have been stored with either sign.
        Math.hypot(g.x + v[0], g.y + v[1]),
      );
      if (d < nearest) {
        nearest = d;
        best = g;
      }
    }
    if (!best) groups.push({ x: v[0], y: v[1], count: 1 });
    else {
      const sign = Math.hypot(best.x - v[0], best.y - v[1]) <= nearest + 1e-9 ? 1 : -1;
      best.x += (sign * v[0] - best.x) / (best.count + 1);
      best.y += (sign * v[1] - best.y) / (best.count + 1);
      best.count++;
    }
  }
  return groups
    .sort((p, q) => q.count - p.count || Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y))
    .slice(0, MAX_VECTORS)
    .map((g) => [g.x, g.y]);
}

interface Trial {
  a: Vec2;
  b: Vec2;
  /** Offset of the lattice's origin from the centre given. */
  o: Vec2;
  score: number;
}

/** Coordinates of p in the basis (a, b) with origin o. */
function coordinates(p: Vec2, t: Pick<Trial, 'a' | 'b' | 'o'>): Vec2 {
  const d: Vec2 = [p[0] - t.o[0], p[1] - t.o[1]];
  const area = cross(t.a, t.b);
  return [cross(d, t.b) / area, cross(t.a, d) / area];
}

/** Indices of the nearest node and the distance to it. */
function nearestNode(p: Vec2, t: Pick<Trial, 'a' | 'b' | 'o'>): LatticeSpot {
  const [u, v] = coordinates(p, t);
  let best: LatticeSpot = { m: 0, n: 0, residual: Infinity };
  // The nearest node of an oblique cell is one of its corners.
  for (const m of [Math.floor(u), Math.floor(u) + 1])
    for (const n of [Math.floor(v), Math.floor(v) + 1]) {
      const residual = Math.hypot(
        (u - m) * t.a[0] + (v - n) * t.b[0],
        (u - m) * t.a[1] + (v - n) * t.b[1],
      );
      if (residual < best.residual) best = { m: m + 0, n: n + 0, residual };
    }
  return best;
}

/** Least-squares a, b and origin over the given spots; the origin stays put with fewer than four. */
function refit(
  points: readonly Vec2[],
  sigmas: readonly number[],
  nodes: readonly (LatticeSpot | null)[],
  t: Trial,
): Trial | null {
  const used = nodes.flatMap((node, i) => (node ? [{ node, i }] : []));
  const free = used.length >= 4;
  const size = free ? 3 : 2;
  const lhs = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const rx = new Array<number>(size).fill(0);
  const ry = new Array<number>(size).fill(0);
  for (const { node, i } of used) {
    const row = free ? [node.m, node.n, 1] : [node.m, node.n];
    const w = 1 / (sigmas[i] as number) ** 2;
    const p = points[i] as Vec2;
    const x = p[0] - (free ? 0 : t.o[0]);
    const y = p[1] - (free ? 0 : t.o[1]);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++)
        (lhs[r] as number[])[c] =
          ((lhs[r] as number[])[c] as number) + w * (row[r] as number) * (row[c] as number);
      rx[r] = (rx[r] as number) + w * (row[r] as number) * x;
      ry[r] = (ry[r] as number) + w * (row[r] as number) * y;
    }
  }
  const sx = solve(lhs, rx);
  const sy = solve(lhs, ry);
  if (!sx || !sy) return null;
  return {
    a: [sx[0] as number, sy[0] as number],
    b: [sx[1] as number, sy[1] as number],
    o: free ? [sx[2] as number, sy[2] as number] : t.o,
    score: 0,
  };
}

/** The score of the header, with what the shift of the centre costs. */
function scoreOf(
  points: readonly Vec2[],
  sigmas: readonly number[],
  t: Trial,
  centreSigma: number,
): number {
  const area = Math.abs(cross(t.a, t.b));
  let sum = 0;
  points.forEach((p, i) => {
    const s = sigmas[i] as number;
    const { residual } = nearestNode(p, t);
    const gain = Math.log(area / (2 * Math.PI * s * s)) - (residual * residual) / (2 * s * s);
    if (gain > 0) sum += gain;
  });
  return sum - Math.min(MAX_SHIFT_COST, dot(t.o, t.o) / (2 * centreSigma * centreSigma));
}

/** Probability of at least k successes in n trials of probability p. */
function binomialTail(n: number, k: number, p: number): number {
  let term = (1 - p) ** n;
  let below = 0;
  for (let i = 0; i < k; i++) {
    below += term;
    term *= ((n - i) / (i + 1)) * (p / (1 - p));
  }
  return Math.max(0, 1 - below);
}

/** The finer lattice that the left-out spots call for, if any (see the header). */
function finerLattice(
  points: readonly Vec2[],
  sigmas: readonly number[],
  t: Trial,
  refine: (start: Trial) => Trial,
): Trial | null {
  const isOn = (p: Vec2, i: number, lattice: Trial) =>
    nearestNode(p, lattice).residual <= 2.5 * (sigmas[i] as number);
  const left = points.map((_, i) => i).filter((i) => !isOn(points[i] as Vec2, i, t));
  const area = Math.abs(cross(t.a, t.b));
  let found: { start: Trial; probability: number } | null = null;
  for (const n of [2, 3])
    // The lattices n times as fine: a/n with b, and a with (b + k a)/n.
    for (let k = -1; k < n; k++) {
      const start: Trial =
        k < 0
          ? { ...t, a: [t.a[0] / n, t.a[1] / n] }
          : { ...t, b: [(t.b[0] + k * t.a[0]) / n, (t.b[1] + k * t.a[1]) / n] };
      const hits = left.filter((i) => isOn(points[i] as Vec2, i, start));
      if (hits.length < 2) continue;
      const spread = hits.reduce((s, i) => s + (sigmas[i] as number) ** 2, 0) / hits.length;
      const chance = Math.min(0.9, ((n - 1) * Math.PI * 6.25 * spread) / area);
      const probability = binomialTail(left.length, hits.length, chance);
      if (probability < 1e-3 && (!found || probability < found.probability))
        found = { start, probability };
    }
  return found && refine(found.start);
}

/**
 * The lattice of a set of spots (image coordinates), or null when there are fewer than two spots
 * besides the centre or they all lie on one line. `centre` is where the direct beam is thought to
 * be; the fitted centre is the lattice node nearest to it.
 */
export function fitSpotLattice(
  spots: readonly (CentrePoint & { intensity?: number })[],
  centre: CentrePoint,
  options: LatticeOptions = {},
): SpotLattice | null {
  const sigma0 = options.sigma ?? 1;
  const minLength = options.minLength ?? 6 * sigma0;
  const points = spots.map((s): Vec2 => [s.x - centre.x, centre.y - s.y]);
  if (points.length < 2) return null;
  const radii = points.map(norm);
  const sigmas = radii.map((r) => Math.hypot(sigma0, RADIAL_SIGMA * r));
  const order = points
    .map((_, i) => i)
    .sort((i, j) => (spots[j]?.intensity ?? 0) - (spots[i]?.intensity ?? 0));
  const sourceOrder = order.slice(0, MAX_SOURCE);
  const source = sourceOrder.map((i) => points[i] as Vec2);
  // Twice the error while the basis is not refined yet.
  const sourceSigmas = sourceOrder.map((i) => 2 * (sigmas[i] as number));
  const vectors = differenceVectors(source, 3 * sigma0, minLength);
  const centreSigma = 3 * sigma0;

  const seen: [Vec2, Vec2][] = [];
  const trials: Trial[] = [];
  for (let i = 0; i < vectors.length; i++)
    for (let j = 0; j < i; j++) {
      const u = vectors[i] as Vec2;
      const v = vectors[j] as Vec2;
      if (Math.abs(cross(u, v)) < 0.1 * norm(u) * norm(v)) continue;
      const [a, b] = reduceBasis(u, v);
      if (norm(a) < minLength) continue;
      const close = (p: Vec2, q: Vec2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.5 * sigma0;
      if (seen.some(([p, q]) => close(p, a) && close(q, b))) continue;
      seen.push([a, b]);
      // The origin: at the centre given, or where one of the brighter spots puts it.
      const origins: Vec2[] = [[0, 0]];
      for (const p of source.slice(0, 20)) {
        const { m, n } = nearestNode(p, { a, b, o: [0, 0] });
        origins.push([p[0] - m * a[0] - n * b[0], p[1] - m * a[1] - n * b[1]]);
      }
      let best: Trial | null = null;
      for (const o of origins) {
        const t: Trial = { a, b, o, score: 0 };
        t.score = scoreOf(source, sourceSigmas, t, centreSigma);
        if (!best || t.score > best.score) best = t;
      }
      if (best) trials.push(best);
    }

  const refine = (start: Trial): Trial => {
    let t = start;
    const { a, b } = start;
    // Outwards: first the spots within two cells, then farther, then all.
    const cell = Math.max(norm(a), norm(b));
    const farthest = Math.max(...radii);
    for (let reach = 2.2 * cell, last = false; !last; reach *= 1.7) {
      last = reach >= farthest;
      for (let k = 0; k < (last ? 4 : 1); k++) {
        const nodes = points.map((p, i) => {
          if ((radii[i] as number) > reach) return null;
          const node = nearestNode(p, t);
          return node.residual <= MAX_SIGMAS * (sigmas[i] as number) ? node : null;
        });
        const next = refit(points, sigmas, nodes, t);
        // Too few spots to change it, or the fit ran away: keep what there is.
        if (!next || Math.abs(cross(next.a, next.b)) < 0.7 * Math.abs(cross(t.a, t.b))) break;
        t = next;
      }
    }
    return { ...t, score: scoreOf(points, sigmas, t, centreSigma) };
  };

  trials.sort((p, q) => q.score - p.score);
  let best: Trial | null = null;
  for (const start of trials.slice(0, 40)) {
    const t = refine(start);
    if (!best || t.score > best.score) best = t;
  }
  if (!best || !(best.score > 0)) return null;
  best = finerLattice(points, sigmas, best, refine) ?? best;
  const [a, b] = reduceBasis(best.a, best.b);
  // The node nearest to the centre given is the direct beam.
  const zero = nearestNode([0, 0], { a, b, o: best.o });
  const o: Vec2 = [
    best.o[0] + zero.m * a[0] + zero.n * b[0],
    best.o[1] + zero.m * a[1] + zero.n * b[1],
  ];
  const fitted = { a, b, o };
  const nodes = points.map((p, i) => {
    const node = nearestNode(p, fitted);
    // A spot on the origin is the direct beam itself, not a reflection.
    if (node.m === 0 && node.n === 0) return null;
    return node.residual <= MAX_SIGMAS * (sigmas[i] as number) ? node : null;
  });
  const explained = nodes.filter((n) => n !== null);
  if (explained.length < 2) return null;
  return {
    centre: { x: centre.x + o[0], y: centre.y - o[1] },
    a,
    b,
    lengthA: norm(a),
    lengthB: norm(b),
    angle: (Math.atan2(cross(a, b), dot(a, b)) * 180) / Math.PI,
    spots: nodes,
    explained: explained.length,
    rms: Math.sqrt(explained.reduce((s, n) => s + n.residual ** 2, 0) / explained.length),
    shift: norm(o),
  };
}
