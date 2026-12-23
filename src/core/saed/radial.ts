/*
 * Radial (azimuthally averaged) intensity profile of a ring pattern about its centre.
 *
 * Every pixel goes into the bin of the distance from its centre (i + ½, j + ½) to the pattern
 * centre: bin k holds the radii [k·w, (k+1)·w) for the bin width w (pixels). The profile value of
 * a bin is the mean or the median grey level of its pixels, plotted at the middle of the bin.
 * The median ignores what covers only a small part of a ring, such as the beam stop, a few bright
 * single-crystal spots or a dead area of the detector; the mean has less noise on a clean pattern.
 * This is the same reduction as ImageJ's Radial Profile plugin and pyFAI's integrate1d with
 * "no splitting" of pixels. An annulus of radius r and width w holds about 2π r w pixels.
 *
 * With an elliptical distortion given, distances are taken after the map that makes the rings
 * round again (see ellipse.ts), which keeps areas, so the same holds.
 */

import type { CentrePoint, GrayImage } from './centre';
import { roundingMap, type Distortion } from './ellipse';

export type RadialStatistic = 'mean' | 'median';

export interface RadialOptions {
  /** Bin width in pixels of the image passed in. */
  binWidth: number;
  statistic: RadialStatistic;
  /** Largest radius (pixels); default the farthest corner. */
  rMax?: number;
  /** Bins with fewer pixels than this are dropped (default 8). */
  minCount?: number;
  /**
   * The profile ends at the first bin, beyond the inscribed circle, whose pixels cover less than
   * this fraction of the full annulus (2π r w): towards the corners of the image a ring is only
   * a short arc, too noisy to measure (default 0, the whole image). Pixels left out by `mask`
   * count as covered: a beam stop hides much of the smallest circles, but the profile goes on
   * beyond it.
   */
  minCoverage?: number;
  /** 1 for pixels to use, 0 for pixels to leave out (for example annotations); default all. */
  mask?: Uint8Array;
  /** Elliptical distortion of the pattern to undo; default none. */
  distortion?: Distortion | null;
}

export interface RadialProfile {
  /** Middle of each kept bin, pixels. */
  r: Float64Array;
  value: Float64Array;
  /** Pixels in each bin. */
  count: Int32Array;
}

export function radialProfile(
  img: GrayImage,
  centre: CentrePoint,
  options: RadialOptions,
): RadialProfile {
  const { width, height, data } = img;
  const w = options.binWidth;
  const { xx, xy, yy } = roundingMap(options.distortion);
  const radius = (dx: number, dy: number) =>
    Math.sqrt((xx * dx + xy * dy) ** 2 + (xy * dx + yy * dy) ** 2);
  const corners = [
    [0, 0],
    [width, 0],
    [0, height],
    [width, height],
  ].map(([x, y]) => radius((x as number) - centre.x, (y as number) - centre.y));
  const rMax = options.rMax ?? Math.max(...corners);
  const bins = Math.max(1, Math.ceil(rMax / w));
  const count = new Int32Array(bins);
  const inside = new Int32Array(bins);
  const median = options.statistic === 'median';
  const mask = options.mask;
  // Grey levels 0…255 (all the images here) are counted per bin, which gives the exact median.
  let integer = true;
  if (median) {
    for (let i = 0; i < data.length; i++) {
      const v = data[i] as number;
      if (!(Number.isInteger(v) && v >= 0 && v <= 255)) {
        integer = false;
        break;
      }
    }
  }
  const sum = new Float64Array(bins);
  const histograms = median && integer ? new Int32Array(bins * 256) : null;
  const lists: number[][] | null =
    median && !integer ? Array.from({ length: bins }, () => []) : null;
  for (let y = 0; y < height; y++) {
    const dy = y + 0.5 - centre.y;
    for (let x = 0; x < width; x++) {
      const r = radius(x + 0.5 - centre.x, dy);
      if (r >= rMax) continue;
      const k = Math.floor(r / w);
      inside[k] = (inside[k] as number) + 1;
      if (mask && !mask[y * width + x]) continue;
      const v = data[y * width + x] as number;
      count[k] = (count[k] as number) + 1;
      if (histograms) histograms[k * 256 + v] = (histograms[k * 256 + v] as number) + 1;
      else if (lists) (lists[k] as number[]).push(v);
      else sum[k] = (sum[k] as number) + v;
    }
  }
  const minCount = options.minCount ?? 8;
  const rs: number[] = [];
  const values: number[] = [];
  const counts: number[] = [];
  const minCoverage = options.minCoverage ?? 0;
  for (let k = 0; k < bins; k++) {
    const n = count[k] as number;
    if (
      minCoverage > 0 &&
      k > 0 &&
      (inside[k] as number) < minCoverage * 2 * Math.PI * (k + 0.5) * w * w
    )
      break;
    if (n < minCount) continue;
    let value: number;
    if (histograms) {
      // Median of n values: the mean of the values at ranks ⌊(n−1)/2⌋ and ⌊n/2⌋.
      const lo = (n - 1) >> 1;
      const hi = n >> 1;
      let seen = 0;
      let a = -1;
      let b = -1;
      for (let g = 0; g < 256 && b < 0; g++) {
        seen += histograms[k * 256 + g] as number;
        if (a < 0 && seen > lo) a = g;
        if (seen > hi) b = g;
      }
      value = (a + b) / 2;
    } else if (lists) {
      const list = (lists[k] as number[]).sort((p, q) => p - q);
      value = ((list[(n - 1) >> 1] as number) + (list[n >> 1] as number)) / 2;
    } else {
      value = (sum[k] as number) / n;
    }
    rs.push((k + 0.5) * w);
    values.push(value);
    counts.push(n);
  }
  return {
    r: Float64Array.from(rs),
    value: Float64Array.from(values),
    count: Int32Array.from(counts),
  };
}

/**
 * Radius (pixels) inside which the direct beam is clipped: the first circle from the centre
 * outwards with less than 2 % of its usable pixels at or above the clipping level `white`. Grey
 * levels inside it are not a measurement, and a clipped top that ends in a steep fall looks like a
 * peak once a smooth background is subtracted, so a profile starts outside it.
 */
export function clippedRadius(
  img: GrayImage,
  centre: CentrePoint,
  mask?: Uint8Array,
  white = img.white ?? 250,
): number {
  const { width, height, data } = img;
  const n = Math.ceil(Math.min(width, height) / 2);
  const all = new Int32Array(n);
  const clipped = new Int32Array(n);
  const [y0, y1] = [Math.max(0, Math.floor(centre.y - n)), Math.min(height, centre.y + n)];
  const [x0, x1] = [Math.max(0, Math.floor(centre.x - n)), Math.min(width, centre.x + n)];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = y * width + x;
      const r = Math.floor(Math.sqrt((x + 0.5 - centre.x) ** 2 + (y + 0.5 - centre.y) ** 2));
      if (r >= n || (mask && !mask[i])) continue;
      all[r] = (all[r] as number) + 1;
      if ((data[i] as number) >= white) clipped[r] = (clipped[r] as number) + 1;
    }
  let r = 0;
  let outer = 0;
  // Circles hidden by the beam stop say nothing: the search goes on outside them.
  for (; r < n; r++) {
    if (all[r] === 0) continue;
    if ((clipped[r] as number) < 0.02 * (all[r] as number)) break;
    outer = r + 1;
  }
  return outer;
}
