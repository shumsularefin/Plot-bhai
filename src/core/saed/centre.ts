/*
 * Finding the centre of a diffraction pattern (where the direct beam would hit the detector).
 *
 * A kinematic diffraction pattern is centrosymmetric (Friedel's law: I(g) = I(−g)), and a ring
 * pattern is symmetric about its centre in any case, so the centre c is the point about which
 * the image best matches itself rotated by 180°: I(c + v) ≈ I(c − v) for every offset v.
 *
 * 1. Coarse: the image f (mean removed) convolved with itself, (f ∗ f)(t) = Σ_x f(x) f(t − x),
 *    is largest at t = 2c, where every pixel is paired with its mirror image through c. The
 *    convolution is computed by fast Fourier transform on a copy at most 256 pixels across,
 *    zero-padded to avoid wrap-around, and the peak is placed to a fraction of a pixel with a
 *    parabola through its neighbours.
 * 2. Fine: starting there, a compass search (step halved whenever no neighbour is better, down
 *    to 0.02 pixel) minimises the mean absolute difference |I(c + v) − I(c − v)| over a fixed
 *    set of offsets v in an annulus, with grey levels read by bilinear interpolation. Each
 *    difference is capped at three times the median difference at the start, so a beam stop,
 *    which has no mirror image, counts like any other mismatch instead of dominating.
 *
 * A circle can also be fitted to points the user clicks on one ring (Kåsa's algebraic fit:
 * I. Kåsa, IEEE Trans. Instrum. Meas. 25 (1976) 8–14), which minimises Σ (x² + y² + D x + E y + F)²,
 * linear in D, E and F; centre (−D/2, −E/2), radius √(D²/4 + E²/4 − F).
 *
 * Coordinates are continuous image coordinates: pixel (i, j) covers [i, i+1) × [j, j+1), so its
 * centre is at (i + ½, j + ½).
 */

import { solve } from '../math/linear';

export interface GrayImage {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** Grey level of burned-in scale bars and labels; 250 or more in an 8-bit image (default). */
  white?: number;
}

export interface CentrePoint {
  x: number;
  y: number;
}

/** Grey level at a continuous position by bilinear interpolation between pixel centres; NaN outside. */
export function sampleAt(img: GrayImage, x: number, y: number): number {
  const fx = x - 0.5;
  const fy = y - 0.5;
  if (fx < 0 || fy < 0 || fx > img.width - 1 || fy > img.height - 1) return Number.NaN;
  const x0 = Math.min(Math.floor(fx), img.width - 2);
  const y0 = Math.min(Math.floor(fy), img.height - 2);
  const tx = fx - x0;
  const ty = fy - y0;
  const i = y0 * img.width + x0;
  const d = img.data;
  const w = img.width;
  if (img.width === 1 || img.height === 1) return d[i] as number;
  return (
    (1 - ty) * ((1 - tx) * (d[i] as number) + tx * (d[i + 1] as number)) +
    ty * ((1 - tx) * (d[i + w] as number) + tx * (d[i + w + 1] as number))
  );
}

export interface CircleFit {
  x: number;
  y: number;
  r: number;
  /** Root-mean-square distance of the points from the circle. */
  rms: number;
}

/** Least-squares circle through three or more points (Kåsa); null when they are on a line. */
export function fitCircle(points: readonly CentrePoint[]): CircleFit | null {
  if (points.length < 3) return null;
  // Centred on the mean for numerical stability.
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const a = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const b = [0, 0, 0];
  for (const p of points) {
    const x = p.x - mx;
    const y = p.y - my;
    const row = [x, y, 1];
    const rhs = -(x * x + y * y);
    for (let i = 0; i < 3; i++) {
      const ai = a[i] as number[];
      for (let j = 0; j < 3; j++)
        ai[j] = (ai[j] as number) + (row[i] as number) * (row[j] as number);
      b[i] = (b[i] as number) + (row[i] as number) * rhs;
    }
  }
  const sol = solve(a, b);
  if (!sol) return null;
  const [dd, ee, ff] = sol as [number, number, number];
  const r2 = (dd * dd + ee * ee) / 4 - ff;
  if (!(r2 > 0) || !Number.isFinite(r2)) return null;
  const cx = -dd / 2 + mx;
  const cy = -ee / 2 + my;
  const r = Math.sqrt(r2);
  const rms = Math.sqrt(
    points.reduce((s, p) => s + (Math.hypot(p.x - cx, p.y - cy) - r) ** 2, 0) / points.length,
  );
  return { x: cx, y: cy, r, rms };
}

/** In-place radix-2 complex FFT of length n (a power of two); inverse without the 1/n factor. */
function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = (re[b] as number) * cr - (im[b] as number) * ci;
        const xi = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - xr;
        im[b] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/** 2D FFT of an n × n array stored row by row. */
function fft2(re: Float64Array, im: Float64Array, n: number, inverse: boolean): void {
  const rr = new Float64Array(n);
  const ri = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    const row = re.subarray(y * n, (y + 1) * n);
    const rowI = im.subarray(y * n, (y + 1) * n);
    fft(row, rowI, inverse);
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      rr[y] = re[y * n + x] as number;
      ri[y] = im[y * n + x] as number;
    }
    fft(rr, ri, inverse);
    for (let y = 0; y < n; y++) {
      re[y * n + x] = rr[y] as number;
      im[y * n + x] = ri[y] as number;
    }
  }
}

/** Vertex offset of the parabola through (−1, a), (0, b), (1, c), within ±½. */
function parabolaOffset(a: number, b: number, c: number): number {
  const den = a - 2 * b + c;
  if (!(den < 0)) return 0;
  return Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
}

/** Largest side of the copy the coarse search runs on. */
const COARSE_SIDE = 256;

/** Step 1: the centre from the peak of the image's self-convolution. */
export function coarseCentre(img: GrayImage): CentrePoint {
  const factor = Math.max(1, Math.ceil(Math.max(img.width, img.height) / COARSE_SIDE));
  const w = Math.floor(img.width / factor);
  const h = Math.floor(img.height / factor);
  const small = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = 0; dy < factor; dy++)
        for (let dx = 0; dx < factor; dx++)
          // Levels beyond white exist in images deeper than 8 bits; cut off, one very bright spot
          // cannot outweigh the rest of the pattern.
          sum += Math.min(255, img.data[(y * factor + dy) * img.width + x * factor + dx] as number);
      small[y * w + x] = sum / (factor * factor);
    }
  }
  let mean = 0;
  for (const v of small) mean += v;
  mean /= small.length;
  let n = 1;
  while (n < 2 * Math.max(w, h)) n <<= 1;
  const re = new Float64Array(n * n);
  const im = new Float64Array(n * n);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) re[y * n + x] = (small[y * w + x] as number) - mean;
  fft2(re, im, n, false);
  for (let i = 0; i < re.length; i++) {
    const a = re[i] as number;
    const b = im[i] as number;
    re[i] = a * a - b * b;
    im[i] = 2 * a * b;
  }
  fft2(re, im, n, true);
  // t = 2c in index units; keep c in the middle 80 % of the image, away from edge effects.
  let best = -Infinity;
  let bx = w - 1;
  let by = h - 1;
  for (let ty = Math.floor(0.2 * h); ty <= Math.ceil(1.8 * h) - 2 && ty < n; ty++) {
    for (let tx = Math.floor(0.2 * w); tx <= Math.ceil(1.8 * w) - 2 && tx < n; tx++) {
      const v = re[ty * n + tx] as number;
      if (v > best) {
        best = v;
        bx = tx;
        by = ty;
      }
    }
  }
  const at = (x: number, y: number) => re[y * n + x] as number;
  const ox = bx > 0 && bx < n - 1 ? parabolaOffset(at(bx - 1, by), best, at(bx + 1, by)) : 0;
  const oy = by > 0 && by < n - 1 ? parabolaOffset(at(bx, by - 1), best, at(bx, by + 1)) : 0;
  // Pixels i and j are mirror images through c when (i + ½) + (j + ½) = 2c, so c = (t + 1) / 2.
  return { x: ((bx + ox + 1) / 2) * factor, y: ((by + oy + 1) / 2) * factor };
}

export interface RefineOptions {
  /** Offsets nearer the centre than this (pixels) are not used, for example to skip the direct beam. */
  rMin: number;
  /** Largest offset used (pixels); the default reaches 90 % of the way to the nearest edge. */
  rMax?: number;
  /** About this many offsets are compared. */
  samples?: number;
  /** 1 for pixels to use, 0 for pixels to leave out (for example the beam stop); default all. */
  mask?: Uint8Array;
}

/** Offsets v (half a turn is enough: v and −v give the same pair) spread evenly over the annulus. */
function offsets(rMin: number, rMax: number, samples: number): Float64Array {
  const area = (Math.PI / 2) * (rMax * rMax - rMin * rMin);
  const spacing = Math.max(1, Math.sqrt(area / samples));
  const out: number[] = [];
  for (let r = Math.max(rMin, spacing / 2); r <= rMax; r += spacing) {
    const count = Math.max(1, Math.round((Math.PI * r) / spacing));
    for (let k = 0; k < count; k++) {
      const a = (Math.PI * (k + 0.5)) / count;
      out.push(r * Math.cos(a), r * Math.sin(a));
    }
  }
  return Float64Array.from(out);
}

/** Mean capped absolute difference between the image and its 180° rotation about (cx, cy). */
function asymmetry(
  img: GrayImage,
  v: Float64Array,
  cx: number,
  cy: number,
  cap: number,
  mask?: Uint8Array,
): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < v.length; i += 2) {
    const dx = v[i] as number;
    const dy = v[i + 1] as number;
    if (mask && !(masked(mask, img, cx + dx, cy + dy) && masked(mask, img, cx - dx, cy - dy)))
      continue;
    const a = sampleAt(img, cx + dx, cy + dy);
    const b = sampleAt(img, cx - dx, cy - dy);
    if (Number.isNaN(a) || Number.isNaN(b)) continue;
    sum += Math.min(Math.abs(a - b), cap);
    count++;
  }
  return count > 0 ? sum / count : Infinity;
}

/** True when the pixel under (x, y) is used (inside the image and not masked out). */
function masked(mask: Uint8Array, img: GrayImage, x: number, y: number): boolean {
  const i = Math.floor(x);
  const j = Math.floor(y);
  return i >= 0 && j >= 0 && i < img.width && j < img.height && mask[j * img.width + i] === 1;
}

function medianDifference(
  img: GrayImage,
  v: Float64Array,
  cx: number,
  cy: number,
  mask?: Uint8Array,
): number {
  const diffs: number[] = [];
  for (let i = 0; i < v.length; i += 2) {
    if (
      mask &&
      !(
        masked(mask, img, cx + (v[i] as number), cy + (v[i + 1] as number)) &&
        masked(mask, img, cx - (v[i] as number), cy - (v[i + 1] as number))
      )
    )
      continue;
    const a = sampleAt(img, cx + (v[i] as number), cy + (v[i + 1] as number));
    const b = sampleAt(img, cx - (v[i] as number), cy - (v[i + 1] as number));
    if (!Number.isNaN(a) && !Number.isNaN(b)) diffs.push(Math.abs(a - b));
  }
  diffs.sort((p, q) => p - q);
  return diffs[diffs.length >> 1] ?? 0;
}

export interface CentreResult extends CentrePoint {
  /** Mean capped |I(c + v) − I(c − v)| at the result, in grey levels: lower is more symmetric. */
  asymmetry: number;
  /** The same, as a fraction of the mean grey level over the offsets (0 = perfectly symmetric). */
  relativeAsymmetry: number;
}

/** Step 2: compass search for the most symmetric centre near `start`. */
export function refineCentre(
  img: GrayImage,
  start: CentrePoint,
  options: RefineOptions,
): CentreResult {
  const edge = Math.min(start.x, start.y, img.width - start.x, img.height - start.y);
  const rMax = Math.max(options.rMin + 2, options.rMax ?? 0.9 * edge);
  const v = offsets(options.rMin, rMax, options.samples ?? 60000);
  const median = medianDifference(img, v, start.x, start.y, options.mask);
  const cap = Math.max(1, 3 * median);
  let cx = start.x;
  let cy = start.y;
  let cost = asymmetry(img, v, cx, cy, cap, options.mask);
  let step = 2;
  for (let iter = 0; iter < 400 && step >= 0.02; iter++) {
    let moved = false;
    for (const [dx, dy] of [
      [step, 0],
      [-step, 0],
      [0, step],
      [0, -step],
    ] as const) {
      const c = asymmetry(img, v, cx + dx, cy + dy, cap, options.mask);
      if (c < cost) {
        cost = c;
        cx += dx;
        cy += dy;
        moved = true;
        break;
      }
    }
    if (!moved) step /= 2;
  }
  let level = 0;
  let count = 0;
  for (let i = 0; i < v.length; i += 2) {
    const a = sampleAt(img, cx + (v[i] as number), cy + (v[i + 1] as number));
    if (!Number.isNaN(a)) {
      level += a;
      count++;
    }
  }
  const mean = count > 0 ? level / count : 0;
  return { x: cx, y: cy, asymmetry: cost, relativeAsymmetry: mean > 0 ? cost / mean : 0 };
}

/**
 * Pixels of a beam stop (or another opaque object) near the centre: darker than a third of the
 * median grey level of their own circle about `centre`, where that median is clearly above the
 * dark level (the 2nd percentile of the image) . Returns 1 for usable pixels.
 */
export function beamStopMask(img: GrayImage, centre: CentrePoint): Uint8Array {
  const { width, height, data } = img;
  const n = width * height;
  const sorted = Float64Array.from({ length: Math.min(n, 20000) }, (_, i) =>
    Number(data[Math.floor((i * n) / Math.min(n, 20000))]),
  ).sort();
  const dark = sorted[Math.floor(0.02 * sorted.length)] as number;
  const rMax = Math.ceil(Math.hypot(width, height));
  const bins: number[][] = Array.from({ length: rMax + 1 }, () => []);
  // A sample of each circle is enough for its median.
  for (let y = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 2) {
      const r = Math.round(Math.hypot(x + 0.5 - centre.x, y + 0.5 - centre.y));
      (bins[r] as number[]).push(data[y * width + x] as number);
    }
  const medians = bins.map((b) => {
    if (b.length === 0) return 0;
    b.sort((p, q) => p - q);
    return b[b.length >> 1] as number;
  });
  const mask = new Uint8Array(n).fill(1);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const r = Math.round(Math.hypot(x + 0.5 - centre.x, y + 0.5 - centre.y));
      const m = medians[r] as number;
      if (m > dark + 8 && (data[y * width + x] as number) < dark + (m - dark) / 3)
        mask[y * width + x] = 0;
    }
  return mask;
}

/**
 * Both steps: coarse centre from the self-convolution, then the compass search, which leaves out
 * the beam stop found about the coarse centre (it has no mirror image and would pull the centre
 * towards itself).
 */
export function findCentre(img: GrayImage, options: RefineOptions): CentreResult {
  const coarse = coarseCentre(img);
  const mask = options.mask ?? beamStopMask(img, coarse);
  const first = refineCentre(img, coarse, { ...options, mask });
  // The stop is found again about the better centre, and the search repeated from there.
  return refineCentre(img, first, { ...options, mask: options.mask ?? beamStopMask(img, first) });
}
