/*
 * Elliptical distortion of a ring pattern: measuring it on the rings, and undoing it.
 *
 * The projector lenses of a TEM magnify slightly more along one direction than across it, so
 * rings come out as similar ellipses, typically with axes that differ by one to a few per cent.
 * Averaged around circles, such a ring is broadened and its peak can shift. An ellipse fitting
 * method for such patterns was published by D. R. G. Mitchell and J. A. Van den Berg,
 * Ultramicroscopy 160 (2016) 140–145 (doi:10.1016/j.ultramic.2015.10.009). The method below is
 * this site's own; the paper itself was not read.
 *
 * Model. A circle of radius R becomes an ellipse of the same area with the axis ratio q = a/b ≥ 1
 * and the long axis at the direction φ. With η = ½ ln q, its radius at the direction θ is
 *   r(θ) = R / √(cosh 2η − sinh 2η cos 2(θ − φ)) = R [1 + η cos 2(θ − φ) + O(η²)].
 * The map that makes it round again shortens the long axis by e^−η and stretches the short one by
 * e^η. It keeps areas, so the mean scale of the pattern (pixels to 1/nm) does not change.
 *
 * Measurement.
 * 1. Each ring is cut into 36 sectors of 10°. In each, the ring's displacement δ is the shift that
 *    best fits (least squares, weighted by the pixels per bin) a Gaussian of the ring's width on a
 *    straight background, with neighbouring rings that reach into the window fitted as well. Its
 *    standard error follows from the curvature of the sum of squares at the best shift. Sectors
 *    where the ring is not clearly there (height under 5 standard errors), mostly hidden, or where
 *    the best shift lies at the end of the search range are left out: gaps between texture arcs,
 *    the beam stop and the edge of the image.
 * 2. All sectors of all rings are fitted together with
 *      δ = R_k (c_k + A cos 2θ + B sin 2θ) + x cos θ + y sin θ,
 *    c_k a small correction to the radius of ring k, (A, B) = η (cos 2φ, sin 2φ) and (x, y) an
 *    error of the centre in pixels, which moves every ring alike. The fit is robust (Tukey's
 *    biweight, c = 5), and each ring's sectors carry an extra scatter found from their residuals,
 *    so a spotty ring, whose sectors each hold a few spots, counts for less than a smooth one.
 * 3. The pattern is made round with the result, and steps 1 and 2 are repeated until nothing is
 *    left to correct, so the first-order model is exact at the end.
 * The standard errors are those of the fit, enlarged when the rings disagree with each other by
 * more than they allow (Birge's ratio), and by the last change of the result: on spotty rings the
 * sectors that qualify differ a little from round to round.
 *
 * The result is only given when the sectors support it: 18 or more, over at least half of all
 * directions (θ and θ + 180° give the same information), with no gap over 60°, and a standard
 * error of q below 0.01. It is called significant when (A, B) differs from zero at the 0.1 % level
 * (χ² with 2 degrees of freedom above 13.8) and changes q by more than 0.001.
 *
 * Coordinates are image coordinates with y downwards. The azimuth of the long axis is given as it
 * is seen on the screen: degrees anticlockwise from the horizontal, 0 to 180.
 */

import { invert } from '../math/linear';
import type { CentrePoint, GrayImage } from './centre';

export interface Distortion {
  /** Long axis divided by short axis, 1 or more. */
  ratio: number;
  /** Direction of the long axis, degrees anticlockwise from the horizontal on screen, 0 to 180. */
  azimuth: number;
}

/** Symmetric 2 × 2 map [[xx, xy], [xy, yy]] acting on offsets from the centre in the image. */
export interface RoundingMap {
  xx: number;
  xy: number;
  yy: number;
}

/** The area-preserving map that turns the distorted pattern into a round one. */
export function roundingMap(d: Distortion | null | undefined): RoundingMap {
  if (!d || d.ratio === 1) return { xx: 1, xy: 0, yy: 1 };
  const eta = Math.log(d.ratio) / 2;
  const a = (-d.azimuth * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const [along, across] = [Math.exp(-eta), Math.exp(eta)];
  return {
    xx: along * c * c + across * s * s,
    xy: (along - across) * c * s,
    yy: along * s * s + across * c * c,
  };
}

/** Radius of the round ring that the image point at the offset (dx, dy) belongs to. */
export function roundRadius(d: Distortion | null | undefined, dx: number, dy: number): number {
  const { xx, xy, yy } = roundingMap(d);
  return Math.hypot(xx * dx + xy * dy, xy * dx + yy * dy);
}

/**
 * Offset from the centre of the point at which the distorted ring of mean radius `radius` crosses
 * the image direction `angle` (radians, y downwards).
 */
export function ringPoint(
  d: Distortion | null | undefined,
  radius: number,
  angle: number,
): CentrePoint {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const r = radius / roundRadius(d, c, s);
  return { x: r * c, y: r * s };
}

/** The distortion with (A, B) = η (cos 2φ, sin 2φ) in image coordinates. */
function fromVector(a: number, b: number): Distortion {
  const eta = Math.hypot(a, b);
  const azimuth = ((-Math.atan2(b, a) / 2) * 180) / Math.PI;
  return { ratio: Math.exp(2 * eta), azimuth: ((azimuth % 180) + 180) % 180 };
}

function toVector(d: Distortion | null | undefined): [number, number] {
  if (!d) return [0, 0];
  const eta = Math.log(d.ratio) / 2;
  const phi = (-d.azimuth * Math.PI) / 180;
  return [eta * Math.cos(2 * phi), eta * Math.sin(2 * phi)];
}

/** One distortion that does the same as `second`, found after `first` was undone. */
export function combineDistortions(first: Distortion, second: Distortion): Distortion {
  const m = roundingMap(first);
  const n = roundingMap(second);
  // Squared round radius = vᵀ (N M)ᵀ (N M) v; the long axis is where this form is smallest.
  const p = [n.xx * m.xx + n.xy * m.xy, n.xx * m.xy + n.xy * m.yy] as const;
  const q = [n.xy * m.xx + n.yy * m.xy, n.xy * m.xy + n.yy * m.yy] as const;
  const sxx = p[0] * p[0] + q[0] * q[0];
  const sxy = p[0] * p[1] + q[0] * q[1];
  const syy = p[1] * p[1] + q[1] * q[1];
  const spread = Math.hypot(sxx - syy, 2 * sxy);
  const eta = Math.asinh(spread / 2) / 2;
  if (!(eta > 0)) return { ratio: 1, azimuth: 0 };
  return fromVector((-eta * (sxx - syy)) / spread, (-eta * 2 * sxy) / spread);
}

export interface DistortionMeasurement extends Distortion {
  ok: true;
  /** Standard errors of the ratio and of the azimuth (degrees). */
  ratioError: number;
  azimuthError: number;
  /** Differs from the distortion the measurement started from (none by default) beyond chance. */
  significant: boolean;
  /** What is left of the centre error: move the centre by this much (pixels of the image). */
  shift: CentrePoint;
  shiftError: number;
  /** Rings and ring sectors the result rests on. */
  rings: number;
  sectors: number;
}

export type DistortionOutcome =
  DistortionMeasurement | { ok: false; reason: 'no-rings' | 'few-sectors' | 'gaps' | 'uncertain' };

export interface DistortionOptions {
  /** 1 for pixels to use, 0 for pixels to leave out; default all. */
  mask?: Uint8Array;
  /** The distortion already corrected when the ring radii were measured; default none. */
  start?: Distortion | null;
}

const SECTORS = 36;
/** Largest number of rounds of measuring and undoing. */
const ROUNDS = 6;

interface Window {
  radius: number;
  sigma: number;
  /** Half the range of shifts searched, and the radii used, pixels. */
  search: number;
  from: number;
  to: number;
  neighbours: { radius: number; sigma: number }[];
}

/** The part of the profile used for each ring: windows do not overlap, so no pixel counts twice. */
function windowsOf(
  rings: readonly { radius: number; sigma: number }[],
  relative: number,
): Window[] {
  return rings.map(({ radius, sigma }, i) => {
    const search = relative * radius + 1.5;
    const half = search + 2.5 * sigma;
    const before = rings[i - 1];
    const after = rings[i + 1];
    return {
      radius,
      sigma,
      search,
      from: Math.max(1, radius - half, before ? (before.radius + radius) / 2 : 0),
      to: Math.min(radius + half, after ? (after.radius + radius) / 2 : Infinity),
      neighbours: rings.filter(
        (o, k) => k !== i && Math.abs(o.radius - radius) < half + search + 3 * o.sigma,
      ),
    };
  });
}

interface Bins {
  count: Float64Array;
  r: Float64Array;
  value: Float64Array;
}

interface LineFit {
  rss: number;
  /** Height of the ring and its standard error. */
  height: number;
  heightError: number;
  /** Bins fitted minus parameters. */
  free: number;
}

/** Least squares of a straight background and the ring (with its neighbours) shifted by δ. */
function fitShifted(bins: Bins, w: Window, shift: number, sigma = w.sigma): LineFit | null {
  const k = shift / w.radius;
  const p = 3 + w.neighbours.length;
  const ata = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const atb = new Array<number>(p).fill(0);
  const row = new Array<number>(p).fill(0);
  let yy = 0;
  let n = 0;
  for (let b = 0; b < bins.count.length; b++) {
    const c = bins.count[b] as number;
    if (c === 0) continue;
    const r = (bins.r[b] as number) / c;
    const y = (bins.value[b] as number) / c;
    row[0] = Math.exp(-((r - w.radius - shift) ** 2) / (2 * sigma * sigma));
    row[1] = 1;
    row[2] = (r - w.radius) / (w.to - w.from);
    w.neighbours.forEach((o, i) => {
      row[3 + i] = Math.exp(-((r - o.radius * (1 + k)) ** 2) / (2 * o.sigma * o.sigma));
    });
    for (let i = 0; i < p; i++) {
      const ai = ata[i] as number[];
      const ci = c * (row[i] as number);
      for (let j = 0; j < p; j++) ai[j] = (ai[j] as number) + ci * (row[j] as number);
      atb[i] = (atb[i] as number) + ci * y;
    }
    yy += c * y * y;
    n++;
  }
  if (n < p + 3) return null;
  // A neighbour whose tail hardly reaches the window would make the system singular.
  for (let i = 3; i < p; i++) {
    const ai = ata[i] as number[];
    ai[i] = (ai[i] as number) + 1e-3 * ((ata[1] as number[])[1] as number);
  }
  const inverse = invert(ata);
  if (!inverse) return null;
  let rss = yy;
  let height = 0;
  for (let i = 0; i < p; i++) {
    const x = (inverse[i] as number[]).reduce((s, v, j) => s + v * (atb[j] as number), 0);
    if (i === 0) height = x;
    rss -= x * (atb[i] as number);
  }
  const free = n - p;
  const variance = Math.max(0, rss) / free;
  const error = Math.sqrt(Math.max(0, variance * ((inverse[0] as number[])[0] as number)));
  return { rss: Math.max(0, rss), height, heightError: error, free };
}

/** The shift of the ring in one sector, or null where it cannot be measured. */
function sectorShift(bins: Bins, w: Window): { shift: number; error: number } | null {
  const step = Math.min(0.5, w.sigma / 2);
  const half = Math.ceil(w.search / step);
  const fits = Array.from({ length: 2 * half + 1 }, (_, i) =>
    fitShifted(bins, w, (i - half) * step),
  );
  const cost = (i: number) => {
    const fit = fits[i];
    return fit && fit.height > 0 ? fit.rss : Infinity;
  };
  let best = 0;
  for (let i = 1; i < fits.length; i++) if (cost(i) < cost(best)) best = i;
  const fit = fits[best];
  if (!fit || best === 0 || best === fits.length - 1) return null;
  if (fit.height < 5 * fit.heightError || !(fit.height > 0)) return null;
  const [a, b, c] = [cost(best - 1), cost(best), cost(best + 1)];
  const curvature = (a - 2 * b + c) / 2;
  if (!(curvature > 0) || !Number.isFinite(curvature)) return null;
  const offset = Math.max(-0.5, Math.min(0.5, (a - c) / (4 * curvature)));
  const variance = fit.rss / Math.max(1, fit.free - 1);
  return {
    shift: (best - half + offset) * step,
    error: Math.max(0.01, step * Math.sqrt(variance / curvature)),
  };
}

interface Sample {
  ring: number;
  angle: number;
  shift: number;
  error: number;
}

interface Fit {
  /** c_k of each ring that has samples, then A, B, x, y. */
  x: number[];
  covariance: number[][];
  used: Sample[];
}

/** Step 2: the robust fit of all sectors of all rings. */
function fitSamples(samples: readonly Sample[], radii: readonly number[]): Fit | null {
  const m = radii.length;
  const p = m + 4;
  const design = samples.map((s) => {
    const row = new Array<number>(p).fill(0);
    const radius = radii[s.ring] as number;
    row[s.ring] = radius;
    row[m] = radius * Math.cos(2 * s.angle);
    row[m + 1] = radius * Math.sin(2 * s.angle);
    row[m + 2] = Math.cos(s.angle);
    row[m + 3] = Math.sin(s.angle);
    return row;
  });
  const extra = new Array<number>(m).fill(0.25);
  let robust = samples.map(() => 1);
  let x: number[] = [];
  let inverse: number[][] | null = null;
  const spread = (s: Sample) => Math.hypot(s.error, extra[s.ring] as number);
  const residual = (i: number) =>
    (samples[i] as Sample).shift -
    (design[i] as number[]).reduce((sum, v, j) => sum + v * (x[j] as number), 0);
  for (let round = 0; round < 20; round++) {
    const ata = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const atb = new Array<number>(p).fill(0);
    samples.forEach((s, i) => {
      const w = (robust[i] as number) / spread(s) ** 2;
      if (w === 0) return;
      const row = design[i] as number[];
      for (let j = 0; j < p; j++) {
        const wj = w * (row[j] as number);
        if (wj === 0) continue;
        const aj = ata[j] as number[];
        for (let k = 0; k < p; k++) aj[k] = (aj[k] as number) + wj * (row[k] as number);
        atb[j] = (atb[j] as number) + wj * s.shift;
      }
    });
    // A ring whose every sector was rejected has nothing to say about its own radius.
    for (let j = 0; j < m; j++) {
      const aj = ata[j] as number[];
      if (aj[j] === 0) aj[j] = 1;
    }
    inverse = invert(ata);
    if (!inverse) return null;
    x = inverse.map((row) => row.reduce((sum, v, j) => sum + v * (atb[j] as number), 0));
    const off = samples.map((_, i) => residual(i));
    // Scatter of each ring's sectors beyond their own errors, from the median |residual|.
    for (let k = 0; k < m; k++) {
      const mine = samples.flatMap((s, i) => (s.ring === k ? [i] : []));
      if (mine.length === 0) continue;
      const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1] as number;
      const scatter = 1.4826 * middle(mine.map((i) => Math.abs(off[i] as number)));
      const own = middle(mine.map((i) => (samples[i] as Sample).error));
      // Few sectors follow their own radius: their residuals are smaller than the true scatter.
      const free = mine.length / Math.max(1, mine.length - 1 - (4 * mine.length) / samples.length);
      extra[k] = Math.sqrt(Math.max(0.05 ** 2, scatter * scatter * free - own * own));
    }
    robust = samples.map((s, i) => {
      const z = (off[i] as number) / spread(s) / 5;
      return Math.abs(z) < 1 ? (1 - z * z) ** 2 : 0;
    });
  }
  if (!inverse) return null;
  const used = samples.filter((_, i) => (robust[i] as number) > 0.1);
  // Residuals larger than the errors allow enlarge the errors.
  let chi2 = 0;
  let weight = 0;
  samples.forEach((s, i) => {
    chi2 += (robust[i] as number) * (residual(i) / spread(s)) ** 2;
    weight += robust[i] as number;
  });
  const active = new Set(used.map((s) => s.ring)).size;
  const scale = Math.max(1, chi2 / Math.max(1, weight - active - 4));
  const agreement = ringAgreement(samples, design, robust, samples.map(spread), x, m);
  return {
    x,
    covariance: inverse.map((row) => row.map((v) => v * scale * agreement)),
    used,
  };
}

/**
 * How much more the rings disagree about (A, B) than their errors allow: the reduced χ² of the
 * values found ring by ring about the common one, at least 1. A texture that hides part of an
 * unresolved pair of rings, for example, can make a single ring look elliptical on its own.
 */
function ringAgreement(
  samples: readonly Sample[],
  design: readonly number[][],
  robust: readonly number[],
  spread: readonly number[],
  x: readonly number[],
  m: number,
): number {
  let chi2 = 0;
  let count = 0;
  for (let k = 0; k < m; k++) {
    const mine = samples.flatMap((s, i) =>
      s.ring === k && (robust[i] as number) > 0.1 ? [i] : [],
    );
    if (mine.length < 12) continue;
    // What is left after the common fit, as c, A and B of this ring alone.
    const ata = Array.from({ length: 3 }, () => [0, 0, 0]);
    const atb = [0, 0, 0];
    for (const i of mine) {
      const full = design[i] as number[];
      const row = [full[k] as number, full[m] as number, full[m + 1] as number];
      const w = (robust[i] as number) / (spread[i] as number) ** 2;
      const left =
        (samples[i] as Sample).shift - full.reduce((sum, v, j) => sum + v * (x[j] as number), 0);
      for (let a = 0; a < 3; a++) {
        const line = ata[a] as number[];
        for (let b = 0; b < 3; b++)
          line[b] = (line[b] as number) + w * (row[a] as number) * (row[b] as number);
        atb[a] = (atb[a] as number) + w * (row[a] as number) * left;
      }
    }
    const inverse = invert(ata);
    if (!inverse) continue;
    const [, a, b] = inverse.map((row) =>
      row.reduce((sum, v, j) => sum + v * (atb[j] as number), 0),
    ) as [number, number, number];
    chi2 += quadratic(a, b, inverse, 1);
    count++;
  }
  return count > 1 ? Math.max(1, chi2 / (2 * (count - 1))) : 1;
}

/** (a, b) C⁻¹ (a, b)ᵀ for the 2 × 2 block of the covariance matrix that starts at `at`. */
function quadratic(a: number, b: number, covariance: readonly number[][], at: number): number {
  const c = (i: number, j: number) => (covariance[at + i] as number[])[at + j] as number;
  const det = c(0, 0) * c(1, 1) - c(0, 1) ** 2;
  return det > 0 ? (a * a * c(1, 1) - 2 * a * b * c(0, 1) + b * b * c(0, 0)) / det : 0;
}

/** Sums over the pixels of each ring window, sector by sector, in the rounded pattern. */
function collect(
  img: GrayImage,
  centre: CentrePoint,
  map: RoundingMap,
  windows: readonly Window[],
  mask: Uint8Array | undefined,
): Bins[][] {
  const bins = windows.map((w) =>
    Array.from({ length: SECTORS }, (): Bins => {
      const n = Math.ceil(w.to - w.from);
      return {
        count: new Float64Array(n),
        r: new Float64Array(n),
        value: new Float64Array(n),
      };
    }),
  );
  const reach = Math.max(...windows.map((w) => w.to));
  // Which window a radius falls in, looked up in quarter pixels.
  const lookup = new Int16Array(Math.ceil(4 * reach) + 1).fill(-1);
  windows.forEach((w, k) => {
    for (let q = Math.floor(4 * w.from); q <= 4 * w.to; q++) lookup[q] = k;
  });
  // The rounding map stretches by a few per cent at most.
  const box = Math.ceil(1.2 * reach);
  const { width, height, data } = img;
  const x1 = Math.min(width - 1, Math.floor(centre.x + box));
  const y1 = Math.min(height - 1, Math.floor(centre.y + box));
  for (let y = Math.max(0, Math.floor(centre.y - box)); y <= y1; y++) {
    const dy = y + 0.5 - centre.y;
    for (let x = Math.max(0, Math.floor(centre.x - box)); x <= x1; x++) {
      const i = y * width + x;
      if (mask && !mask[i]) continue;
      const dx = x + 0.5 - centre.x;
      const u = map.xx * dx + map.xy * dy;
      const v = map.xy * dx + map.yy * dy;
      const r = Math.sqrt(u * u + v * v);
      const k = lookup[Math.floor(4 * r)] ?? -1;
      if (k < 0) continue;
      const w = windows[k] as Window;
      if (r < w.from || r >= w.to) continue;
      const turn = Math.atan2(v, u) / (2 * Math.PI) + 1;
      const sector = Math.floor(turn * SECTORS) % SECTORS;
      const bin = (bins[k] as Bins[])[sector] as Bins;
      const b = Math.floor(r - w.from);
      bin.count[b] = (bin.count[b] as number) + 1;
      bin.r[b] = (bin.r[b] as number) + r;
      bin.value[b] = (bin.value[b] as number) + (data[i] as number);
    }
  }
  return bins;
}

/** The width σ that fits the ring best over all its sectors, near the one it has now. */
function refineSigma(sectors: readonly Bins[], w: Window): number {
  const whole: Bins = {
    count: new Float64Array(w.to - w.from + 1),
    r: new Float64Array(w.to - w.from + 1),
    value: new Float64Array(w.to - w.from + 1),
  };
  for (const s of sectors)
    s.count.forEach((c, b) => {
      whole.count[b] = (whole.count[b] as number) + c;
      whole.r[b] = (whole.r[b] as number) + (s.r[b] as number);
      whole.value[b] = (whole.value[b] as number) + (s.value[b] as number);
    });
  let best = w.sigma;
  let least = Infinity;
  for (let k = 0.6; k < 1.41; k += 0.1) {
    const sigma = Math.max(0.6, k * w.sigma);
    const fit = fitShifted(whole, w, 0, sigma);
    if (fit && fit.height > 0 && fit.rss < least) {
      least = fit.rss;
      best = sigma;
    }
  }
  return best;
}

/**
 * Measures the elliptical distortion on the given rings (radii and widths in pixels of the image,
 * from the centre outwards, taken from the profile with `start` corrected).
 */
export function measureDistortion(
  img: GrayImage,
  centre: CentrePoint,
  rings: readonly { radius: number; fwhm: number | null }[],
  options: DistortionOptions = {},
): DistortionOutcome {
  const widths = rings.flatMap((r) => (r.fwhm !== null && r.fwhm > 0 ? [r.fwhm] : []));
  widths.sort((a, b) => a - b);
  const typical = widths[widths.length >> 1];
  if (typical === undefined) return { ok: false, reason: 'no-rings' };
  let lines = rings
    .map((r) => ({ radius: r.radius, sigma: Math.max(0.6, (r.fwhm ?? typical) / 2.355) }))
    .sort((a, b) => a.radius - b.radius);
  let total: Distortion = options.start ?? { ratio: 1, azimuth: 0 };
  let at = centre;
  let fit: Fit | null = null;
  let left = Infinity;
  for (let round = 0; round < ROUNDS; round++) {
    // The first round looks for up to 3 % either way, later ones for what is left.
    const windows = windowsOf(lines, round === 0 && !options.start ? 0.03 : 0.008);
    const map = roundingMap(total);
    const bins = collect(img, at, map, windows, options.mask);
    const samples: Sample[] = [];
    windows.forEach((w, ring) => {
      const area = (Math.PI * (w.to ** 2 - w.from ** 2)) / SECTORS;
      (bins[ring] as Bins[]).forEach((sector, s) => {
        if (sector.count.reduce((sum, v) => sum + v, 0) < 0.6 * area) return;
        const found = sectorShift(sector, w);
        if (found) samples.push({ ring, angle: (2 * Math.PI * (s + 0.5)) / SECTORS, ...found });
      });
    });
    if (samples.length < 18) return { ok: false, reason: 'few-sectors' };
    fit = fitSamples(
      samples,
      lines.map((l) => l.radius),
    );
    if (!fit) return { ok: false, reason: 'gaps' };
    const m = lines.length;
    const [a, b, x, y] = fit.x.slice(m) as [number, number, number, number];
    total = combineDistortions(total, fromVector(a, b));
    // The centre error was measured in the rounded pattern (map with determinant 1).
    at = { x: at.x + map.yy * x - map.xy * y, y: at.y - map.xy * x + map.xx * y };
    lines = lines.map((l, k) => ({
      radius: l.radius * (1 + Math.max(-0.03, Math.min(0.03, fit?.x[k] as number))),
      sigma: refineSigma(bins[k] as Bins[], windows[k] as Window),
    }));
    left = Math.hypot(a, b);
    if (round > 0 && left < 1e-4 && Math.hypot(x, y) < 0.02) break;
  }
  if (!fit) return { ok: false, reason: 'no-rings' };

  const { used, covariance } = fit;
  const m = lines.length;
  if (used.length < 18) return { ok: false, reason: 'few-sectors' };
  // Directions covered, with opposite sectors taken together.
  const half = SECTORS / 2;
  const covered = new Array<boolean>(half).fill(false);
  for (const s of used) covered[Math.floor((s.angle / (2 * Math.PI)) * SECTORS) % half] = true;
  let gap = 0;
  for (let i = 0, run = 0; i < 2 * half; i++) {
    run = covered[i % half] ? 0 : run + 1;
    gap = Math.max(gap, run);
  }
  if (covered.filter(Boolean).length < half / 2 || gap > half / 3)
    return { ok: false, reason: 'gaps' };

  const c = (i: number, j: number) => (covariance[m + i] as number[])[m + j] as number;
  const mean = (c(0, 0) + c(1, 1)) / 2;
  const worst = Math.sqrt(mean + Math.hypot((c(0, 0) - c(1, 1)) / 2, c(0, 1)));
  if (!(2 * worst < 0.01) || left > Math.max(1e-3, 3 * worst))
    return { ok: false, reason: 'uncertain' };
  const [a, b] = toVector(total);
  const [a0, b0] = toVector(options.start);
  const eta = Math.hypot(a, b);
  // Standard errors along (A, B), which changes the ratio, and across it, which turns the axes.
  const [u, v] = eta > 0 ? [a / eta, b / eta] : [1, 0];
  const along = Math.sqrt(u * u * c(0, 0) + 2 * u * v * c(0, 1) + v * v * c(1, 1) + left * left);
  const across = Math.sqrt(v * v * c(0, 0) - 2 * u * v * c(0, 1) + u * u * c(1, 1) + left * left);
  return {
    ok: true,
    ...total,
    ratioError: 2 * total.ratio * along,
    azimuthError: Math.min(90, ((across / (2 * Math.max(eta, 1e-9))) * 180) / Math.PI),
    significant:
      quadratic(a - a0, b - b0, covariance, m) > 13.8 && 2 * Math.hypot(a - a0, b - b0) > 1e-3,
    shift: { x: at.x - centre.x, y: at.y - centre.y },
    shiftError: Math.sqrt((c(2, 2) + c(3, 3)) / 2),
    rings: new Set(used.map((s) => s.ring)).size,
    sectors: used.length,
  };
}
