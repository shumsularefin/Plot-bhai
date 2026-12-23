/*
 * Finding the spots of a single-crystal diffraction pattern.
 *
 * 1. The image is smoothed with the 3 × 3 binomial filter (1 2 1)ᵀ(1 2 1)/16, and everything
 *    broader than a chosen window (the largest spot expected) is removed with the white top-hat of
 *    filters.ts: the glow around the direct beam, inelastic background and Kikuchi bands.
 * 2. The noise is not the same everywhere (it is larger near the direct beam), so its level is
 *    measured in annuli about the centre: the median of the filtered image, and 1.4826 × the median
 *    absolute deviation from it, which equals the standard deviation for Gaussian noise and is not
 *    moved by the few pixels that belong to spots (P. J. Rousseeuw and C. Croux, J. Am. Stat. Assoc.
 *    88 (1993) 1273–1283).
 * 3. A spot is a local maximum more than `minSnr` noise levels above the median of its annulus. The
 *    group of connected pixels above half its height must be compact: larger than a hot pixel, not
 *    longer than the window and not a streak.
 * 4. Its position is the centroid of that group, each pixel weighted by its height above half
 *    maximum. Its intensity is the sum of the filtered image within 1.5 radii of the group, less the
 *    median of the annulus.
 *
 * Left out: the direct beam (everything inside an inner radius), masked pixels (annotations and the
 * beam stop) and spots cut by the edge of the image.
 *
 * Coordinates are continuous image coordinates, as in centre.ts: pixel (i, j) has its centre at
 * (i + ½, j + ½).
 */

import { beamStopMask, type CentrePoint, type GrayImage } from './centre';
import { findAnnotations, maskOutside, whiteTopHat } from './filters';

export interface Spot {
  /** Centroid, continuous image coordinates. */
  x: number;
  y: number;
  /** Height above the local background, grey levels. */
  height: number;
  /** Summed grey levels above the local background. */
  intensity: number;
  /** Diameter of the circle with the area of the group above half height, pixels. */
  fwhm: number;
  /** Height in units of the local noise. */
  snr: number;
}

export interface SpotSearchOptions {
  /** Largest spot expected, pixels: the same window the image was filtered with. */
  window: number;
  /** Smallest height, in units of the local noise. */
  minSnr: number;
  /** Smallest height, percent of the brightest spot. */
  minHeightPercent: number;
  /** Nothing is searched nearer the centre than this, pixels (the direct beam). */
  innerRadius: number;
  /** Of two maxima closer than this (pixels) only the brighter is kept. */
  minSeparation: number;
  /** The noise is taken as at least this, grey levels (rounding hides smaller noise). */
  noiseFloor: number;
  /** 1 for pixels to use, 0 for pixels to leave out; default all. */
  mask?: Uint8Array;
}

export const DEFAULT_SPOT_SEARCH = { minSnr: 8, minHeightPercent: 1 };

/** A group longer than this many times its width is a streak, not a spot. */
const MAX_ASPECT = 3;
/** Fewest pixels above half height: a smoothed hot pixel has five at most. */
const MIN_AREA = 6;

/** Step 1: the image smoothed, with everything broader than `window` pixels removed. */
export function spotImage(img: GrayImage, window: number): Float32Array {
  const { data, width, height } = img;
  const smooth = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const up = Math.max(0, y - 1) * width;
    const at = y * width;
    const down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      const l = Math.max(0, x - 1);
      const r = Math.min(width - 1, x + 1);
      const row = (o: number) =>
        (data[o + l] as number) + 2 * (data[o + x] as number) + (data[o + r] as number);
      smooth[at + x] = (row(up) + 2 * row(at) + row(down)) / 16;
    }
  }
  return whiteTopHat(smooth, width, height, window);
}

/**
 * Radius (pixels) of the direct beam: the farthest pixel, from the centre, of the connected group
 * around the brightest pixel near the centre that is above half its grey level. 0 when the centre
 * is dark (behind a beam stop) or the group is too large to be a beam.
 */
export function directBeamRadius(img: GrayImage, centre: CentrePoint): number {
  const { data, width, height } = img;
  const short = Math.min(width, height);
  const search = Math.max(2, Math.round(0.015 * short));
  const cx = Math.floor(centre.x);
  const cy = Math.floor(centre.y);
  let top = -1;
  let level = -Infinity;
  for (let y = Math.max(0, cy - search); y <= Math.min(height - 1, cy + search); y++)
    for (let x = Math.max(0, cx - search); x <= Math.min(width - 1, cx + search); x++)
      if ((data[y * width + x] as number) > level) {
        level = data[y * width + x] as number;
        top = y * width + x;
      }
  // The level the beam stands on: the median on a circle just outside it, in the glow around it.
  const around: number[] = [];
  for (let k = 0; k < 180; k++) {
    const x = Math.floor(centre.x + 0.1 * short * Math.cos((k * Math.PI) / 90));
    const y = Math.floor(centre.y + 0.1 * short * Math.sin((k * Math.PI) / 90));
    if (x >= 0 && y >= 0 && x < width && y < height) around.push(data[y * width + x] as number);
  }
  around.sort((p, q) => p - q);
  const base = around[around.length >> 1] ?? 0;
  if (top < 0 || level < base + 0.2 * ((img.white ?? 255) - base)) return 0;
  const half = base + (level - base) / 2;
  const limit = 0.08 * short;
  const seen = new Set<number>([top]);
  const stack = [top];
  let radius = 0;
  while (stack.length > 0) {
    const i = stack.pop() as number;
    const x = i % width;
    const y = (i - x) / width;
    radius = Math.max(radius, Math.hypot(x + 0.5 - centre.x, y + 0.5 - centre.y));
    if (radius > limit) return 0;
    for (const j of [
      x > 0 ? i - 1 : -1,
      x < width - 1 ? i + 1 : -1,
      y > 0 ? i - width : -1,
      y < height - 1 ? i + width : -1,
    ])
      if (j >= 0 && !seen.has(j) && (data[j] as number) > half) {
        seen.add(j);
        stack.push(j);
      }
  }
  return radius;
}

/** Median and noise (1.4826 × median absolute deviation) of the filtered image against radius. */
interface NoiseLevels {
  step: number;
  median: Float64Array;
  noise: Float64Array;
}

function noiseLevels(
  net: Float32Array,
  width: number,
  height: number,
  centre: CentrePoint,
  floor: number,
  mask?: Uint8Array,
): NoiseLevels {
  const step = Math.max(8, 0.03 * Math.min(width, height));
  const count = Math.ceil(Math.hypot(width, height) / step) + 1;
  const bins: number[][] = Array.from({ length: count }, () => []);
  // A sample of the pixels is enough for a median.
  const stride = Math.max(1, Math.floor(Math.max(width, height) / 700));
  for (let y = 0; y < height; y += stride)
    for (let x = 0; x < width; x += stride) {
      const i = y * width + x;
      if (mask && !mask[i]) continue;
      const bin = Math.floor(Math.hypot(x + 0.5 - centre.x, y + 0.5 - centre.y) / step);
      bins[Math.min(count - 1, bin)]?.push(net[i] as number);
    }
  const median = new Float64Array(count);
  const noise = new Float64Array(count).fill(floor);
  const middle = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1] as number;
  let last = { m: 0, s: floor };
  bins.forEach((b, k) => {
    // Too few pixels (the corners): the next annulus inwards stands in.
    if (b.length >= 30) {
      const m = middle(b);
      last = { m, s: Math.max(floor, 1.4826 * middle(b.map((v) => Math.abs(v - m)))) };
    }
    median[k] = last.m;
    noise[k] = last.s;
  });
  return { step, median, noise };
}

const levelAt = (n: NoiseLevels, r: number) => {
  const k = Math.min(n.median.length - 1, Math.floor(r / n.step));
  return { median: n.median[k] as number, noise: n.noise[k] as number };
};

type Measured = Pick<Spot, 'x' | 'y' | 'height' | 'intensity' | 'fwhm'>;

/** Steps 3 and 4 for the maximum at pixel `top`; null when it is not a compact spot. */
function measure(
  net: Float32Array,
  width: number,
  height: number,
  top: number,
  base: number,
  window: number,
  mask?: Uint8Array,
): Measured | null {
  const tx = top % width;
  const ty = (top - tx) / width;
  const peak = (net[top] as number) - base;
  if (!(peak > 0)) return null;
  const half = base + peak / 2;
  const reach = Math.max(4, window);
  const seen = new Set<number>([top]);
  const stack = [top];
  let sw = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  while (stack.length > 0) {
    const i = stack.pop() as number;
    const x = i % width;
    const y = (i - x) / width;
    // Cut by the edge, by a mask, or longer than any spot.
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return null;
    if (mask && !mask[i]) return null;
    const dx = x - tx;
    const dy = y - ty;
    if (Math.abs(dx) > reach || Math.abs(dy) > reach) return null;
    const w = (net[i] as number) - half + 1e-9;
    sw += w;
    sx += w * dx;
    sy += w * dy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    for (const j of [i - 1, i + 1, i - width, i + width])
      if (!seen.has(j) && (net[j] as number) > half) {
        seen.add(j);
        stack.push(j);
      }
  }
  const area = seen.size;
  if (area < MIN_AREA) return null;
  const mx = sx / sw;
  const my = sy / sw;
  // Second moments of the group (each pixel with its own 1/12), for its length and width.
  const cxx = sxx / area - mx * mx + 1 / 12;
  const cyy = syy / area - my * my + 1 / 12;
  const cxy = sxy / area - mx * my;
  const mean = (cxx + cyy) / 2;
  const spread = Math.hypot((cxx - cyy) / 2, cxy);
  if (mean + spread > MAX_ASPECT * MAX_ASPECT * Math.max(1e-9, mean - spread)) return null;
  const radius = Math.sqrt(area / Math.PI);
  const r = Math.ceil(1.5 * radius);
  let intensity = 0;
  for (let y = Math.max(0, ty - r); y <= Math.min(height - 1, ty + r); y++)
    for (let x = Math.max(0, tx - r); x <= Math.min(width - 1, tx + r); x++)
      if (Math.hypot(x - tx - mx, y - ty - my) <= 1.5 * radius)
        intensity += (net[y * width + x] as number) - base;
  return {
    x: tx + mx + 0.5,
    y: ty + my + 0.5,
    height: peak,
    intensity: Math.max(0, intensity),
    fwhm: 2 * radius,
  };
}

/** The spots of an image filtered with {@link spotImage}, brightest first. */
export function findSpots(
  net: Float32Array,
  width: number,
  height: number,
  centre: CentrePoint,
  options: SpotSearchOptions,
): Spot[] {
  const { mask, window, minSnr, innerRadius, minSeparation } = options;
  const levels = noiseLevels(net, width, height, centre, options.noiseFloor, mask);
  const tops: { i: number; v: number }[] = [];
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const v = net[i] as number;
      if (v <= 0 || (mask && !mask[i])) continue;
      // Largest of its neighbours; of equal ones (a saturated top) the last in reading order.
      if (
        v < (net[i - 1] as number) ||
        v < (net[i - width - 1] as number) ||
        v < (net[i - width] as number) ||
        v < (net[i - width + 1] as number) ||
        v <= (net[i + 1] as number) ||
        v <= (net[i + width - 1] as number) ||
        v <= (net[i + width] as number) ||
        v <= (net[i + width + 1] as number)
      )
        continue;
      const r = Math.hypot(x + 0.5 - centre.x, y + 0.5 - centre.y);
      if (r < innerRadius) continue;
      const { median, noise } = levelAt(levels, r);
      if (v > median + minSnr * noise) tops.push({ i, v });
    }
  tops.sort((p, q) => q.v - p.v);
  const spots: Spot[] = [];
  for (const { i } of tops) {
    const x = (i % width) + 0.5;
    const y = Math.floor(i / width) + 0.5;
    if (spots.some((s) => Math.hypot(s.x - x, s.y - y) < Math.max(minSeparation, 0.75 * s.fwhm)))
      continue;
    const { median, noise } = levelAt(levels, Math.hypot(x - centre.x, y - centre.y));
    const spot = measure(net, width, height, i, median, window, mask);
    if (!spot || Math.hypot(spot.x - centre.x, spot.y - centre.y) < innerRadius) continue;
    if (spots.some((s) => Math.hypot(s.x - spot.x, s.y - spot.y) < minSeparation)) continue;
    spots.push({ ...spot, snr: spot.height / noise });
  }
  const brightest = spots.reduce((m, s) => Math.max(m, s.height), 0);
  return spots.filter((s) => s.height >= (options.minHeightPercent / 100) * brightest);
}

/**
 * The spot at a place the user clicked: the brightest pixel within `reach` of it, measured like
 * any other. When nothing compact is there, the place itself, with no intensity.
 */
export function spotAt(
  net: Float32Array,
  width: number,
  height: number,
  at: CentrePoint,
  options: { reach: number; window: number },
): Measured {
  let top = -1;
  let level = 0;
  const { reach } = options;
  for (let y = Math.max(0, Math.floor(at.y - reach)); y <= Math.min(height - 1, at.y + reach); y++)
    for (let x = Math.max(0, Math.floor(at.x - reach)); x <= Math.min(width - 1, at.x + reach); x++)
      if (
        Math.hypot(x + 0.5 - at.x, y + 0.5 - at.y) <= reach &&
        (net[y * width + x] as number) > level
      ) {
        level = net[y * width + x] as number;
        top = y * width + x;
      }
  const spot = top < 0 ? null : measure(net, width, height, top, 0, options.window);
  if (spot && Math.hypot(spot.x - at.x, spot.y - at.y) <= reach) return spot;
  return { x: at.x, y: at.y, height: 0, intensity: 0, fwhm: 0 };
}

export interface SpotSettings {
  /** Largest spot expected, pixels; null = 4 % of the short side of the image. */
  window: number | null;
  minSnr: number;
  minHeightPercent: number;
  /** Nothing is searched nearer the centre than this, pixels; null = just outside the direct beam. */
  innerRadius: number | null;
  /** Leave out burned-in scale bars and labels. */
  maskAnnotations: boolean;
}

export const DEFAULT_SPOT_SETTINGS: SpotSettings = {
  window: null,
  ...DEFAULT_SPOT_SEARCH,
  innerRadius: null,
  maskAnnotations: true,
};

export interface SpotSearch {
  spots: Spot[];
  /** The filtered image, for measuring a spot the user clicks. */
  net: Float32Array;
  /** 0 on annotations and the beam stop. */
  mask: Uint8Array;
  /** The window and the inner radius used, pixels. */
  window: number;
  innerRadius: number;
}

/** The last filtered copy of each image: the filter does not depend on the centre. */
const filtered = new WeakMap<GrayImage, { window: number; net: Float32Array }>();

/** The whole search on one image: filter, masks, direct beam and spots. */
export function searchSpots(
  img: GrayImage,
  centre: CentrePoint,
  settings: SpotSettings = DEFAULT_SPOT_SETTINGS,
): SpotSearch {
  const { width, height, data } = img;
  const short = Math.min(width, height);
  const window = Math.max(5, Math.round(settings.window ?? Math.max(15, 0.04 * short)));
  const beam = directBeamRadius(img, centre);
  const innerRadius = settings.innerRadius ?? Math.max(0.01 * short, beam > 0 ? 1.4 * beam + 3 : 0);
  let last = filtered.get(img);
  if (last?.window !== window) {
    last = { window, net: spotImage(img, window) };
    filtered.set(img, last);
  }
  const { net } = last;
  const mask = beamStopMask(img, centre);
  if (settings.maskAnnotations) {
    const boxes = findAnnotations(data, width, height, centre, {
      minSize: Math.max(12, 0.015 * short),
      keepRadius: innerRadius,
      keepDiscs: true,
      ...(img.white !== undefined && { white: img.white }),
    });
    maskOutside(boxes, width, height).forEach((v, i) => {
      if (!v) mask[i] = 0;
    });
  }
  const spots = findSpots(net, width, height, centre, {
    window,
    minSnr: settings.minSnr,
    minHeightPercent: settings.minHeightPercent,
    innerRadius,
    minSeparation: Math.max(4, 0.008 * short),
    // Whole grey levels hide noise below about one; deeper images have finer steps.
    noiseFloor: img.white === undefined ? 1 : 1e-5 * img.white,
    mask,
  });
  return { spots, net, mask, window, innerRadius };
}
