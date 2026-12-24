/*
 * Indexing a single-crystal spot pattern: the zone axis and the hkl of every spot.
 *
 * Geometry. The spots of the zero-order Laue zone are the reciprocal-lattice points h = (h k l)
 * perpendicular to the zone axis [u v w]: h u + k v + l w = 0 (D. B. Williams and C. B. Carter,
 * Transmission Electron Microscopy, 2nd ed., Springer 2009, chapter 18). For two reflections
 * h₁ and h₂ the zone axis is h₁ × h₂, reduced to the smallest whole numbers, in every crystal
 * system. Lengths and angles come from the reciprocal metric tensor G* of the cell:
 *   |g(h)|² = hᵀ G* h,   g(h₁)·g(h₂) = h₁ᵀ G* h₂,
 * so no crystal system needs a formula of its own.
 *
 * Search. The pattern gives a reduced basis a, b (spotLattice.ts). Every pair of reflections
 * (h₁, h₂) of the phase is compared with it. With P the 2 × 2 matrix of g(h₁), g(h₂) in their own
 * plane and O that of a, b, the map from calculated to measured is F = O P⁻¹. Its singular values
 * λ₁ ≥ λ₂ give
 *   scale       s = √(λ₁ λ₂)               (1 when the calibration is right),
 *   distortion  e = (λ₁ − λ₂) / (λ₁ + λ₂)   (0 when all ratios and angles agree).
 * e collects the misfits of |g₁|, |g₂|, |g₁ ± g₂| and the angle between them in one number: over
 * the pattern the spacings deviate by at most ± e, the angles by at most e radians. It does not
 * depend on the scale, so a pattern without a calibration is indexed by e alone.
 *
 * Which zone it is seen along. The axis points out of the image towards the viewer, for an image as
 * recorded. For a mirrored image (an upside-down film) the sign is reversed.
 *
 * Absences. Reflections forbidden by the centring are never there. Those forbidden by glide planes
 * and screw axes, or with |F| = 0 for the atoms at hand, can appear by double diffraction when
 * they are the sum of two allowed reflections of the zone (Williams and Carter, chapter 18): they
 * are shown, and they do not count against a solution.
 *
 * Ranking. Each solution has a cost, −2 ln of its relative likelihood; the lowest wins:
 *   (e/σ_e)²                      σ_e = 0.7 % (lens distortion) and the error of the fitted basis;
 *   ((s − 1)/σ_s)²                with a calibration, σ_s = 40 % of the scale error allowed;
 *   25 m / (S + 6)                of S strong spots, m are missing: predicted, with a kinematic |F|²
 *                                 at least 10 % of the strongest, inside the measured range and
 *                                 not hidden, but not observed (+ 6: few spots say little);
 *   6 ln K                        when the zone has K times as many lattice points as the basis
 *                                 found, so that all the others must be too weak to see;
 *   3 per forbidden spot observed that double diffraction cannot explain;
 *   2 ln N                        N the number of different zones of the phase with an axis no
 *                                 longer than this one: a large cell and a high-index axis offer
 *                                 many more chances to fit by accident.
 * The weights are my own choice, set on simulated patterns (see scripts/validation/saed). Solutions
 * within 6 of the best (a likelihood ratio of 20) are reported as fitting equally well.
 *
 * The expected number of accidental fits at least as good. The shape of a plane lattice is a point
 * of the modular domain, whose hyperbolic area is π/3; the shapes within a distortion e of a given
 * one fill 4πe² of it. With M zones of the phase to choose from, about 12 e² M fit by chance.
 *
 * 180° ambiguity. A zero-order zone pattern has a two-fold axis whatever the crystal, so (h k l) and
 * (−h −k −l) of every spot can be exchanged. The zone axis is not affected, but the orientation of
 * the crystal about it is known only up to 180° unless the axis itself has even symmetry.
 */

import { crystalFromStored } from '../xrd/structure/geometry';
import {
  dSpacing,
  expandAtoms,
  reciprocalMetric,
  structureFactorSquared,
  type FormFactors,
} from '../xrd/reference/powder';
import { isSystematicAbsence, type Symop } from '../xrd/reference/symmetry';
import type { ReferencePhase } from '../xrd/reference/types';
import { cellVolume } from '../xrd/rietveld/cell';
import { electronScattering } from './electron';
import { cross, dot, norm, type LatticeSpot, type Vec2 } from './spotLattice';

export type Hkl = [number, number, number];

const crossHkl = (a: Hkl, b: Hkl): Hkl => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dotHkl = (a: Hkl, b: Hkl) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

/** One number for each reflection with indices up to ±500, for sets and maps. */
const keyOf = (h: number, k: number, l: number) => (h * 1000 + k) * 1000 + l;

/** The smallest whole numbers in the same direction. */
export function primitive(v: Hkl): Hkl {
  const d = gcd(gcd(v[0], v[1]), v[2]) || 1;
  // + 0 turns −0 into 0.
  return [v[0] / d + 0, v[1] / d + 0, v[2] / d + 0];
}

/** R·u for a row-major matrix. */
const rotateAxis = (r: readonly number[], u: Hkl): Hkl =>
  [0, 3, 6].map(
    (i) => (r[i] as number) * u[0] + (r[i + 1] as number) * u[1] + (r[i + 2] as number) * u[2] + 0,
  ) as Hkl;
/** h·R: what the operation makes of a reflection. */
const rotateIndices = (r: readonly number[], h: Hkl): Hkl =>
  [0, 1, 2].map(
    (i) => h[0] * (r[i] as number) + h[1] * (r[i + 3] as number) + h[2] * (r[i + 6] as number) + 0,
  ) as Hkl;
const determinant = (r: readonly number[]) =>
  dotHkl([r[0], r[1], r[2]] as Hkl, crossHkl([r[3], r[4], r[5]] as Hkl, [r[6], r[7], r[8]] as Hkl));

/** What the indexing needs to know of a phase, prepared once. */
export interface ZonePhase {
  phase: ReferencePhase;
  gStar: readonly number[];
  volume: number;
  /** Rotation parts of the Laue group (the point group with an inversion centre added). */
  laue: number[][];
  /** Centring translations, fractions of the cell; (0, 0, 0) alone for a primitive cell. */
  centring: (readonly [number, number, number])[];
  /** False for a reflection forbidden by the centring, which nothing can bring back. */
  onLattice: (h: Hkl) => boolean;
  /**
   * Kinematic |F|² for electrons (Å²); 0 when forbidden. NaN for an allowed reflection of a phase
   * whose atoms are not known.
   */
  strength: (h: Hkl) => number;
  fromStructure: boolean;
}

/** The rotations (entries −1, 0, 1) that leave a reciprocal metric unchanged. */
function metricSymmetry(gStar: readonly number[]): number[][] {
  const found: number[][] = [];
  const metric = (p: Hkl, q: Hkl) =>
    [0, 1, 2].reduce(
      (s, i) =>
        s +
        [0, 1, 2].reduce(
          (t, j) => t + (p[i] as number) * (gStar[3 * i + j] as number) * (q[j] as number),
          0,
        ),
      0,
    );
  const vectors: Hkl[] = [];
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) vectors.push([i, j, k]);
  const near = (a: number, b: number, size: number) => Math.abs(a - b) < 2e-4 * size;
  const rows = [0, 4, 8].map((d) =>
    vectors.filter((v) => near(metric(v, v), gStar[d] as number, gStar[d] as number)),
  );
  const size = (i: number, j: number) =>
    Math.sqrt((gStar[4 * i] as number) * (gStar[4 * j] as number));
  for (const a of rows[0] as Hkl[])
    for (const b of rows[1] as Hkl[]) {
      if (!near(metric(a, b), gStar[1] as number, size(0, 1))) continue;
      for (const c of rows[2] as Hkl[])
        if (
          near(metric(a, c), gStar[2] as number, size(0, 2)) &&
          near(metric(b, c), gStar[5] as number, size(1, 2))
        )
          found.push([...a, ...b, ...c]);
    }
  return found;
}

/** Prepares a phase: from its structure when it has one, otherwise from its stored lines. */
export function prepareZonePhase(phase: ReferencePhase, factors: FormFactors): ZonePhase {
  const gStar = reciprocalMetric(phase.cell);
  const base = { phase, gStar, volume: cellVolume(phase.cell) };
  if (phase.structure && phase.structure.atoms.length > 0) {
    const crystal = crystalFromStored(phase.cell, phase.structure);
    const sites = expandAtoms(crystal);
    const isIdentity = (op: Symop) => op.rot.every((v, i) => v === (i % 4 === 0 ? 1 : 0));
    const translations = crystal.ops.filter(isIdentity);
    const laue = new Map<string, number[]>();
    for (const op of crystal.ops)
      for (const sign of [1, -1]) {
        const r = op.rot.map((v) => sign * v + 0);
        laue.set(r.join(), r);
      }
    const cache = new Map<number, number>();
    const strengthOf = (h: Hkl): number => {
      const key = keyOf(...h);
      let f2 = cache.get(key);
      if (f2 === undefined) {
        f2 = isSystematicAbsence(crystal.ops, h)
          ? 0
          : structureFactorSquared(sites, h, dSpacing(gStar, ...h), factors, (element, s2) =>
              electronScattering(element, s2, factors),
            );
        cache.set(key, f2);
      }
      return f2;
    };
    return {
      ...base,
      laue: [...laue.values()],
      centring: translations.length > 0 ? translations.map((op) => op.trans) : [[0, 0, 0]],
      onLattice: (h) => !isSystematicAbsence(translations, h),
      strength: strengthOf,
      fromStructure: true,
    };
  }
  // No atoms: a reflection is allowed when it, or an equivalent of the cell's own symmetry, is among
  // the stored lines. Lines that are missing for another reason then look forbidden.
  const laue = metricSymmetry(gStar);
  const listed = new Set<string>();
  for (const peak of phase.peaks)
    for (const h of peak.hkl) for (const r of laue) listed.add(rotateIndices(r, h).join());
  const finest = Math.min(Infinity, ...phase.peaks.map((p) => p.d));
  return {
    ...base,
    laue,
    centring: [[0, 0, 0]],
    onLattice: () => true,
    strength: (h) =>
      listed.has(h.join()) || dSpacing(gStar, ...h) < finest * 1.0001 ? Number.NaN : 0,
    fromStructure: false,
  };
}

/** −1, 0 or 1 as the first list sorts before, with or after the second. */
function compare(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] as number) - (b[i] as number);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/**
 * Sort key of a zone axis among its equivalents: fewest minus signs first, then as papers write it,
 * [011] and [112] in cubic crystals, [100] and [210] in the others.
 */
const axisKey = (u: Hkl, cubic: boolean): number[] => [
  u.filter((v) => v < 0).length,
  ...(cubic ? u : u.map((v) => -v)),
];

/** The representative of a zone axis among all its equivalents, both senses included. */
export function zoneFamily(zone: ZonePhase, axis: Hkl): Hkl {
  const cubic = zone.phase.crystalSystem === 'cubic';
  let best = axis;
  for (const r of zone.laue) {
    const u = rotateAxis(r, axis);
    if (compare(axisKey(u, cubic), axisKey(best, cubic)) < 0) best = u;
  }
  return best;
}

/** True for a cell whose directions are also written with four indices [U V T W]. */
export function hasFourIndices(phase: Pick<ReferencePhase, 'cell'>): boolean {
  const { a, b, alpha, beta, gamma } = phase.cell;
  return (
    Math.abs(a - b) < 1e-3 * a &&
    Math.abs(alpha - 90) < 1e-3 &&
    Math.abs(beta - 90) < 1e-3 &&
    Math.abs(gamma - 120) < 1e-3
  );
}

/** Weber's four indices of a direction: U = (2u − v)/3, V = (2v − u)/3, T = −(U + V), W = w. */
export function fourIndexAxis([u, v, w]: Hkl): [number, number, number, number] {
  const four = [2 * u - v, 2 * v - u, -(u + v), 3 * w];
  const d = four.reduce((s, x) => gcd(s, x), 0) || 1;
  return four.map((x) => x / d + 0) as [number, number, number, number];
}

/** "[011]", or "[1 0 -1]" when an index is negative or has two digits. */
export function formatAxis(axis: readonly number[]): string {
  return `[${axis.every((v) => v >= 0 && v <= 9) ? axis.join('') : axis.join(' ')}]`;
}

/** The measured pattern, relative to the direct beam, x right and y up. */
export interface ObservedPattern {
  /** Reduced basis: in Å⁻¹ with a calibration, in pixels without. */
  a: Vec2;
  b: Vec2;
  /** Positions of all spots, in the same units, with their nodes (null: not on the lattice). */
  spots: readonly { q: Vec2; node: Pick<LatticeSpot, 'm' | 'n'> | null }[];
  calibrated: boolean;
  /** Relative standard error of the basis from the scatter of the spots (rms over pattern size). */
  basisError?: number;
  /** False where a spot could not be seen: outside the image, behind the beam stop, masked. */
  visible?: (q: Vec2) => boolean;
}

export interface IndexOptions {
  /** Largest error of the calibration allowed, as a fraction (0.05 = 5 %). */
  scaleTolerance: number;
  /** Largest distortion e allowed, as a fraction. */
  maxDistortion: number;
  /** Most solutions returned. */
  limit?: number;
}

export const DEFAULT_INDEXING: IndexOptions = { scaleTolerance: 0.06, maxDistortion: 0.025 };

/** Allowed; forbidden but possible by double diffraction; or forbidden outright. */
export type ReflectionStatus = 'allowed' | 'double' | 'forbidden';

export interface IndexedSpot {
  /** Index of the spot in the measured list. */
  spot: number;
  hkl: Hkl;
  status: ReflectionStatus;
  /** Calculated spacing, Å. */
  dCalc: number;
  /** Measured spacing, Å: with the calibration given, or the implied scale without one. */
  dObs: number;
  /** 100 (dObs − dCalc) / dCalc. */
  dDeviation: number;
  /** Difference in direction, degrees, with the crystal in its best orientation. */
  angleDeviation: number;
}

export interface PredictedSpot {
  hkl: Hkl;
  /** Where it should lie, in the units of the pattern, with the implied scale. */
  q: Vec2;
  status: ReflectionStatus;
  /** Kinematic |F|² relative to the strongest predicted spot = 100; null without a structure. */
  intensity: number | null;
  observed: boolean;
  /** Counted as missing: strong, in range, visible, and not observed. */
  missing: boolean;
}

export interface ZoneSolution {
  phase: ReferencePhase;
  /** Zone axis, pointing out of the image; consistent with the hkl of the spots. */
  axis: Hkl;
  /** Representative of the axis among its symmetry equivalents, both senses included. */
  family: Hkl;
  /** Reflections of the basis vectors a and b. */
  h1: Hkl;
  h2: Hkl;
  /** Measured over calculated g: 1.02 means the scale given makes every g 2 % too large. */
  scale: number;
  /** Å⁻¹ per pixel that would make the scale 1; only without a calibration. */
  impliedPerPixel: number | null;
  /** Distortion e: the misfit of shape, whatever the scale. */
  distortion: number;
  spots: IndexedSpot[];
  matched: number;
  total: number;
  /** Matched spots that only double diffraction can explain. */
  byDoubleDiffraction: number;
  /** Mean distance between measured and predicted spots over |g|, percent, scale removed. */
  meanMisfit: number;
  predicted: PredictedSpot[];
  strong: number;
  missing: number;
  /** Other ways to label the spots in this zone, not equivalent by symmetry, that fit as well. */
  otherLabels: number;
  /** Expected number of zones of this phase that would fit as well by accident. */
  chance: number;
  cost: number;
  fromStructure: boolean;
}

const SIGMA_DISTORTION = 0.007;
const STRONG = 0.1;
const MISSING_COST = 25;
const MISSING_SOFTENING = 6;
const SUBLATTICE_COST = 6;
const FORBIDDEN_COST = 3;
/** Solutions whose cost is within this of the best fit about equally well. */
export const RIVAL_COST = 6;
/** Largest number of reflections searched per phase. */
const MAX_REFLECTIONS = 20000;
/** Pairs worked out in full per phase, and how much worse than the best they may be. */
const MAX_PAIRS = 60;
const CUTOFF_COST = 25;
/** The spots must be at least one in this many of the reflections the lattice of the zone allows. */
const MAX_SUBLATTICE = 4;
/** Without a calibration, the first spot is taken to have at least this spacing (Å). */
const UNCALIBRATED_D1 = 1;

interface Pair {
  h1: Hkl;
  h2: Hkl;
  scale: number;
  distortion: number;
  /** In-plane vectors of h1 and h2, Å⁻¹, h1 along x. */
  p1: Vec2;
  p2: Vec2;
  cost: number;
}

/** Scale and distortion between a measured and a calculated basis (see the header). */
function compareBases(a: Vec2, b: Vec2, p1: Vec2, p2: Vec2): { scale: number; distortion: number } {
  const det = cross(p1, p2);
  // F = O P⁻¹, by columns of O and rows of P⁻¹.
  const f = [
    (a[0] * p2[1] - b[0] * p1[1]) / det,
    (b[0] * p1[0] - a[0] * p2[0]) / det,
    (a[1] * p2[1] - b[1] * p1[1]) / det,
    (b[1] * p1[0] - a[1] * p2[0]) / det,
  ] as [number, number, number, number];
  // λ₁ ± λ₂ from the rotational and the symmetric traceless part.
  const sum = Math.hypot(f[0] + f[3], f[2] - f[1]);
  const difference = Math.hypot(f[0] - f[3], f[1] + f[2]);
  return {
    scale: Math.sqrt(Math.max(0, sum * sum - difference * difference)) / 2,
    distortion: difference / sum,
  };
}

/** The Laue operation that brings a labelling to its standard form: the same key for equivalents. */
function labelKey(zone: ZonePhase, h1: Hkl, h2: Hkl): string {
  let best: number[] | null = null;
  for (const r of zone.laue) {
    const key = [...rotateIndices(r, h1), ...rotateIndices(r, h2)];
    if (!best || compare(key, best) < 0) best = key;
  }
  return (best ?? [...h1, ...h2]).join();
}

/** Every pair of reflections of the phase that has the shape (and scale) of the measured basis. */
function findPairs(zone: ZonePhase, observed: ObservedPattern, options: IndexOptions): Pair[] {
  const { gStar } = zone;
  const la = norm(observed.a);
  const lb = norm(observed.b);
  const { scaleTolerance: tol, maxDistortion } = options;
  const slack = 1 + 2 * maxDistortion;
  const metric = (p: Hkl, q: Hkl) =>
    p[0] *
      (q[0] * (gStar[0] as number) + q[1] * (gStar[1] as number) + q[2] * (gStar[2] as number)) +
    p[1] *
      (q[0] * (gStar[3] as number) + q[1] * (gStar[4] as number) + q[2] * (gStar[5] as number)) +
    p[2] *
      (q[0] * (gStar[6] as number) + q[1] * (gStar[7] as number) + q[2] * (gStar[8] as number));

  // Range of |g₁|, and the reflections up to the longest |g₂| it allows.
  const g1Min = observed.calibrated ? la / ((1 + tol) * slack) : 0;
  const g1Max = observed.calibrated ? (la / (1 - tol)) * slack : 1 / UNCALIBRATED_D1;
  const most = Math.cbrt(
    (3 * MAX_REFLECTIONS * zone.centring.length) / (4 * Math.PI * zone.volume),
  );
  const gMax = Math.min(most, g1Max * (lb / la) * slack);
  const { a, b, c } = zone.phase.cell;
  const list: { h: Hkl; g: number }[] = [];
  const [hM, kM, lM] = [a, b, c].map((edge) => Math.floor(edge * gMax)) as Hkl;
  for (let h = -hM; h <= hM; h++)
    for (let k = -kM; k <= kM; k++)
      for (let l = -lM; l <= lM; l++) {
        if (h === 0 && k === 0 && l === 0) continue;
        const hkl: Hkl = [h, k, l];
        const g = Math.sqrt(metric(hkl, hkl));
        if (g <= gMax && zone.onLattice(hkl)) list.push({ h: hkl, g });
      }
  list.sort((p, q) => p.g - q.g);
  const firstAbove = (g: number) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((list[mid] as { g: number }).g < g) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const cosine = dot(observed.a, observed.b) / (la * lb);
  const sigmaE = Math.hypot(SIGMA_DISTORTION, observed.basisError ?? 0);
  const sigmaS = 0.4 * tol;
  const found = new Map<string, Pair>();
  for (let i = firstAbove(g1Min); i < list.length; i++) {
    const first = list[i] as { h: Hkl; g: number };
    if (first.g > g1Max) break;
    // One of each set of equivalents is enough for the first reflection.
    if (zone.laue.some((r) => compare(rotateIndices(r, first.h), first.h) > 0)) continue;
    const ratio = first.g * (lb / la);
    for (let j = firstAbove(ratio / slack); j < list.length; j++) {
      const second = list[j] as { h: Hkl; g: number };
      if (second.g > ratio * slack) break;
      const inner = metric(first.h, second.h);
      if (Math.abs(inner / (first.g * second.g) - cosine) > 2.5 * maxDistortion) continue;
      const p1: Vec2 = [first.g, 0];
      const along = inner / first.g;
      const p2: Vec2 = [along, Math.sqrt(Math.max(0, second.g ** 2 - along * along))];
      if (p2[1] < 1e-6) continue;
      const { scale, distortion } = compareBases(observed.a, observed.b, p1, p2);
      if (distortion > maxDistortion) continue;
      if (observed.calibrated && Math.abs(scale - 1) > tol) continue;
      const axis = crossHkl(first.h, second.h);
      const area = cross(p1, p2);
      const length = axisLength(zone, axis, area);
      // How many times finer the whole zone is than the net of the two reflections.
      const finer = (area * zone.volume) / (zone.centring.length * length);
      if (finer > MAX_SUBLATTICE + 0.5) continue;
      const zones = zonesUpTo(zone, length);
      const cost =
        (distortion / sigmaE) ** 2 +
        (observed.calibrated ? ((scale - 1) / sigmaS) ** 2 : 0) +
        2 * Math.log(Math.max(1, zones)) +
        SUBLATTICE_COST * Math.log(Math.max(1, finer));
      const key = labelKey(zone, first.h, second.h);
      const old = found.get(key);
      if (!old || cost < old.cost)
        found.set(key, { h1: first.h, h2: second.h, scale, distortion, p1, p2, cost });
    }
  }
  return [...found.values()].sort((p, q) => p.cost - q.cost);
}

/**
 * Length (Å) of the shortest lattice vector along the zone axis h₁ × h₂, from the area of the net of
 * the two reflections (Å⁻²): |g₁ × g₂| V = |h₁ × h₂|, the axis in units of the cell edges.
 */
function axisLength(zone: ZonePhase, axis: Hkl, area: number): number {
  const whole = primitive(axis);
  const k = [0, 1, 2].find((i) => whole[i] !== 0) as number;
  // With a centred cell a half, a third or a quarter of the whole-number axis can be a lattice vector.
  const divisor =
    [4, 3, 2].find((n) =>
      zone.centring.some((t) =>
        whole.every((v, i) => {
          const rest = v / n - (t[i] as number);
          return Math.abs(rest - Math.round(rest)) < 1e-3;
        }),
      ),
    ) ?? 1;
  return Math.abs((area * zone.volume * (whole[k] as number)) / (axis[k] as number)) / divisor;
}

/**
 * About how many symmetry-distinct zone axes are no longer than `length` (Å): the lattice points in
 * a sphere, over the order of the Laue group.
 */
function zonesUpTo(zone: ZonePhase, length: number): number {
  const perPoint = zone.volume / zone.centring.length;
  return (4 * Math.PI * length ** 3) / (3 * perPoint * zone.laue.length);
}

/** All lattice reflections h with h·axis = 0, as fractions of h₁ and h₂. */
function zoneNet(zone: ZonePhase, h1: Hkl, h2: Hkl, p1: Vec2, p2: Vec2) {
  const axis = primitive(crossHkl(h1, h2));
  const full = crossHkl(h1, h2);
  const k = [0, 1, 2].find((i) => axis[i] !== 0) as number;
  // The net of h₁, h₂ is a sublattice of index `most` of all whole-number points of the zone.
  const most = Math.abs(Math.round((full[k] as number) / (axis[k] as number)));
  // Its points are (i h₁ + j h₂)/most; collect those that are whole numbers and on the lattice.
  const extra: { u: number; v: number }[] = [];
  for (let i = 0; i < most; i++)
    for (let j = 0; j < most; j++) {
      const h = [0, 1, 2].map((c) => (i * (h1[c] as number) + j * (h2[c] as number)) / most) as Hkl;
      if (
        h.every((v) => Math.abs(v - Math.round(v)) < 1e-9) &&
        zone.onLattice(h.map(Math.round) as Hkl)
      )
        extra.push({ u: i / most, v: j / most });
    }
  const at = (u: number, v: number) => ({
    u,
    v,
    q: [u * p1[0] + v * p2[0], u * p1[1] + v * p2[1]] as Vec2,
    h: [0, 1, 2].map((c) => Math.round(u * (h1[c] as number) + v * (h2[c] as number)) + 0) as Hkl,
  });
  return { axis, extra, at };
}

/** Works out one solution in full: every spot, every predicted spot, and the rest of the cost. */
function complete(
  zone: ZonePhase,
  pair: Pair,
  observed: ObservedPattern,
  options: IndexOptions,
): ZoneSolution {
  const { h1, h2, p1, p2 } = pair;
  const net = zoneNet(zone, h1, h2, p1, p2);
  // Best rotation and scale of the calculated net onto the measured spots, by least squares.
  let re = 0;
  let im = 0;
  let size = 0;
  const calc = (m: number, n: number): Vec2 => [m * p1[0] + n * p2[0], m * p1[1] + n * p2[1]];
  for (const { q, node } of observed.spots) {
    if (!node) continue;
    const p = calc(node.m, node.n);
    const w = 1 / dot(p, p); // equal weight to equal relative errors
    re += w * dot(p, q);
    im += w * cross(p, q);
    size += w * dot(p, p);
  }
  if (size === 0) {
    re = 1;
    size = 1;
  }
  re /= size;
  im /= size;
  const scale = Math.hypot(re, im);
  const place = (p: Vec2): Vec2 => [re * p[0] - im * p[1], im * p[0] + re * p[1]];

  const onNet = observed.spots.filter((s) => s.node !== null);
  const radii = onNet.map((s) => norm(s.q)).sort((p, q) => p - q);
  const farthest = radii[radii.length - 1] ?? 0;
  /** Absences are judged where most of the spots are, not at the faint rim. */
  const judged = radii[Math.floor(0.75 * (radii.length - 1))] ?? 0;
  const seen = new Set(onNet.map((s) => `${s.node?.m},${s.node?.n}`));

  // Every reflection of the zone out to 1.15 times the farthest spot.
  const reach = (1.15 * farthest) / scale;
  const area = cross(p1, p2);
  const mMax = Math.ceil((reach * norm(p2)) / area) + 1;
  const nMax = Math.ceil((reach * norm(p1)) / area) + 1;
  const nodes: { h: Hkl; q: Vec2; f2: number; observed: boolean }[] = [];
  for (let m = -mMax; m <= mMax; m++)
    for (let n = -nMax; n <= nMax; n++)
      for (const { u, v } of net.extra) {
        const node = net.at(m + u, n + v);
        if ((m === 0 && n === 0 && u === 0 && v === 0) || norm(node.q) > reach) continue;
        nodes.push({
          h: node.h,
          q: node.q,
          f2: zone.strength(node.h),
          observed: u === 0 && v === 0 && seen.has(`${m},${n}`),
        });
      }
  const strongest = nodes.reduce((m, k) => Math.max(m, Number.isNaN(k.f2) ? 0 : k.f2), 0);
  // Numerically zero amplitudes (atoms on special positions) count as forbidden.
  const isAllowed = (f2: number) => Number.isNaN(f2) || f2 > 1e-8 * strongest;
  const allowed = nodes.filter((k) => isAllowed(k.f2));
  const allowedKeys = new Set(allowed.map((k) => keyOf(...k.h)));
  const statusOf = (h: Hkl, f2: number): ReflectionStatus => {
    if (isAllowed(f2)) return 'allowed';
    return allowed.some((k) => allowedKeys.has(keyOf(h[0] - k.h[0], h[1] - k.h[1], h[2] - k.h[2])))
      ? 'double'
      : 'forbidden';
  };
  let strong = 0;
  let missing = 0;
  const predicted = nodes.map((k): PredictedSpot => {
    const q = place(k.q);
    const status = statusOf(k.h, k.f2);
    const counts =
      status === 'allowed' &&
      (Number.isNaN(k.f2) || k.f2 >= STRONG * strongest) &&
      norm(q) <= judged * 1.001 &&
      (observed.visible?.(q) ?? true);
    if (counts) strong++;
    const isMissing = counts && !k.observed;
    if (isMissing) missing++;
    return {
      hkl: k.h,
      q,
      status,
      intensity: Number.isNaN(k.f2) ? null : (100 * k.f2) / (strongest || 1),
      observed: k.observed,
      missing: isMissing,
    };
  });

  const spots: IndexedSpot[] = [];
  let misfit = 0;
  let outright = 0;
  observed.spots.forEach(({ q, node }, spot) => {
    if (!node) return;
    const { m, n } = node;
    const hkl = [0, 1, 2].map((c) => m * (h1[c] as number) + n * (h2[c] as number) + 0) as Hkl;
    const p = calc(m, n);
    const ideal = place(p);
    const status = statusOf(hkl, zone.strength(hkl));
    if (status === 'forbidden') outright++;
    misfit += Math.hypot(q[0] - ideal[0], q[1] - ideal[1]) / norm(ideal);
    const dCalc = 1 / norm(p);
    const dObs = (observed.calibrated ? 1 : scale) / norm(q);
    spots.push({
      spot,
      hkl,
      status,
      dCalc,
      dObs,
      dDeviation: (100 * (dObs - dCalc)) / dCalc,
      angleDeviation: (Math.atan2(cross(ideal, q), dot(ideal, q)) * 180) / Math.PI,
    });
  });

  const length = axisLength(zone, crossHkl(h1, h2), area);
  const tol = observed.calibrated ? options.scaleTolerance : null;
  const zones =
    tol === null
      ? zonesUpTo(zone, length)
      : zonesUpTo(zone, length * (1 + tol)) - zonesUpTo(zone, length * (1 - tol));
  return {
    phase: zone.phase,
    axis: net.axis,
    family: zoneFamily(zone, net.axis),
    h1,
    h2,
    scale: observed.calibrated ? scale : 1,
    impliedPerPixel: observed.calibrated ? null : 1 / scale,
    distortion: pair.distortion,
    spots,
    matched: spots.length - outright,
    total: observed.spots.length,
    byDoubleDiffraction: spots.filter((s) => s.status === 'double').length,
    meanMisfit: spots.length > 0 ? (100 * misfit) / spots.length : 0,
    predicted,
    strong,
    missing,
    otherLabels: 0,
    chance: 12 * pair.distortion ** 2 * zones,
    cost:
      pair.cost +
      (MISSING_COST * missing) / (strong + MISSING_SOFTENING) +
      FORBIDDEN_COST * outright,
    fromStructure: zone.fromStructure,
  };
}

/** A direction that no operation of a Laue group leaves in place. */
const GENERAL: Hkl = [7, 17, 31];

/**
 * The labels rewritten with an equivalent set, so the axis reads as papers write it. Only proper
 * rotations are used: an operation with a mirror would turn the axis into its opposite.
 */
function tidy(zone: ZonePhase, s: ZoneSolution): ZoneSolution {
  const cubic = zone.phase.crystalSystem === 'cubic';
  let best: { r: number[]; key: number[] } | null = null;
  for (const r of zone.laue) {
    if (determinant(r) < 0) continue;
    // Indices go with h·R⁻¹ when axes go with R·u, which keeps h·u; R⁻¹ is in the group too.
    const inverse = zone.laue.find(
      (t) => compare(rotateAxis(t, rotateAxis(r, GENERAL)), GENERAL) === 0,
    );
    if (!inverse) continue;
    const h1 = rotateIndices(inverse, s.h1);
    const key = [
      ...axisKey(rotateAxis(r, s.axis), cubic),
      h1.filter((v) => v < 0).length,
      ...h1.map((v) => -v),
    ];
    if (!best || compare(key, best.key) < 0) best = { r: inverse, key };
  }
  if (!best) return s;
  const { r } = best;
  const h1 = rotateIndices(r, s.h1);
  const h2 = rotateIndices(r, s.h2);
  return {
    ...s,
    axis: primitive(crossHkl(h1, h2)),
    h1,
    h2,
    spots: s.spots.map((p) => ({ ...p, hkl: rotateIndices(r, p.hkl) })),
    predicted: s.predicted.map((p) => ({ ...p, hkl: rotateIndices(r, p.hkl) })),
  };
}

/** Every zone of the phases that fits the pattern, best first. */
export function indexPattern(
  zones: readonly ZonePhase[],
  observed: ObservedPattern,
  options: IndexOptions = DEFAULT_INDEXING,
): ZoneSolution[] {
  const all: ZoneSolution[] = [];
  let lowest = Infinity;
  for (const zone of zones) {
    const families = new Map<string, ZoneSolution[]>();
    // Pairs come best first, and working one out can only add to its cost.
    for (const pair of findPairs(zone, observed, options).slice(0, MAX_PAIRS)) {
      if (pair.cost > lowest + CUTOFF_COST) break;
      const solution = complete(zone, pair, observed, options);
      lowest = Math.min(lowest, solution.cost);
      const key = solution.family.join();
      families.set(key, [...(families.get(key) ?? []), solution]);
    }
    for (const same of families.values()) {
      const [best, ...others] = same.sort((p, q) => p.cost - q.cost) as [ZoneSolution];
      const otherLabels = others.filter(
        (s: ZoneSolution) => s.cost - best.cost < RIVAL_COST,
      ).length;
      all.push(tidy(zone, { ...best, otherLabels }));
    }
  }
  return all.sort((p, q) => p.cost - q.cost).slice(0, options.limit ?? 12);
}

/** The solutions, the best included, that the pattern cannot tell apart. */
export function rivals(solutions: readonly ZoneSolution[]): ZoneSolution[] {
  const best = solutions[0];
  return best ? solutions.filter((s) => s.cost - best.cost < RIVAL_COST) : [];
}
