/*
 * Rings from a radial profile: background, peak search and the radius of each ring.
 *
 * Background: the SNIP filter (C. G. Ryan et al., Nucl. Instrum. Methods B 34 (1988) 396–402; see
 * core/xrd/process/background.ts), whose half width should be about the full width of the
 * broadest ring. The fall of the direct beam and the inelastic background are smooth, so SNIP
 * follows them under the rings.
 * Peaks: topographic prominence, as for XRD (core/xrd/peaks/detect.ts).
 * Radius: the vertex of a Gaussian fitted to the points of the background-subtracted peak above
 * half its height (see measureRing), which is not tied to the bin grid; FWHM by linear
 * interpolation of the half-height crossings.
 *
 * The start of the profile. SNIP leaves the first point of a profile as it is and can only clip
 * the points after it as far as the profile reaches on both sides, so any rounded or flat top at
 * the start, such as the foot of the direct beam, is left standing as a hump that rises from zero
 * at the first point. A ring is symmetric about its radius: its inner side is as wide as its
 * outer side. So a peak counts as a ring only when the profile reaches inwards from it by at least
 * 2.5 times the half width of its outer side (3 σ of a Gaussian ring, where it has fallen to 1 %).
 * Otherwise its rise is cut off, and it cannot be told from such a hump.
 */

import { detectPeaks } from '../xrd/peaks/detect';
import { snipBackground } from '../xrd/process/background';
import { solve } from '../math/linear';

export interface RingPeak {
  /** Radius of the ring (same units as the profile's r). */
  radius: number;
  /** Height above the background at the top. */
  height: number;
  /** Full width at half maximum, same units as r; null when a side does not fall to half. */
  fwhm: number | null;
  /** Area under the peak above the background (height × r units), over its half-height span. */
  area: number;
  /** Prominence divided by the local noise level. */
  snr: number;
}

export interface RingSearchOptions {
  /** Smallest prominence, percent of the range of the background-subtracted profile. */
  prominencePercent: number;
  /** Smallest prominence in units of the local noise (0 switches the test off). */
  minSnr: number;
  /** Rings closer than this radius (profile units) are ignored, for example the direct beam. */
  rMin: number;
  /**
   * The profile without the halo filter, at the same radii (see prepare.ts). A ring must stand
   * there with at least 30 % of its height.
   */
  recorded?: Float64Array | undefined;
}

export const DEFAULT_RING_SEARCH: Pick<RingSearchOptions, 'prominencePercent' | 'minSnr'> = {
  prominencePercent: 2,
  minSnr: 4,
};

/** The SNIP background of a profile, with the half width given in profile points. */
export function profileBackground(value: Float64Array, halfWidthPoints: number): Float64Array {
  return snipBackground(value, Math.max(1, Math.round(halfWidthPoints)));
}

/** Centroid radius, height, FWHM and area of the peak at or near index i of y(r). */
export function measureRing(
  r: Float64Array,
  y: Float64Array,
  i: number,
  searchHalfWidth = 0,
): RingPeak | null {
  const n = y.length;
  if (n < 3) return null;
  let top = Math.max(0, Math.min(n - 1, i));
  for (let k = Math.max(0, i - searchHalfWidth); k <= Math.min(n - 1, i + searchHalfWidth); k++)
    if ((y[k] as number) > (y[top] as number)) top = k;
  const height = y[top] as number;
  if (!(height > 0)) return null;
  const half = height / 2;
  let a = top;
  // Down each side while the profile falls, so a shoulder does not take in its taller neighbour.
  while (a > 0 && (y[a - 1] as number) > half && (y[a - 1] as number) <= (y[a] as number)) a--;
  let b = top;
  while (b < n - 1 && (y[b + 1] as number) > half && (y[b + 1] as number) <= (y[b] as number)) b++;
  // Centre: a parabola fitted to ln y over the points above half height, weighted by y²
  // (Caruana's algorithm with the weights of H. Guo, IEEE Signal Process. Mag. 28 (2011) 134–137),
  // which is exact for a Gaussian peak and unbiased for any symmetric one. The top three points
  // are used when the peak is narrower than that.
  const from = b - a >= 2 ? a : Math.max(0, top - 1);
  const to = b - a >= 2 ? b : Math.min(n - 1, top + 1);
  const r0 = r[top] as number;
  const ata = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const atb = [0, 0, 0];
  let sw = 0;
  for (let k = from; k <= to; k++) {
    const v = y[k] as number;
    if (k >= a && k <= b) sw += v;
    if (!(v > 0)) continue;
    const x = (r[k] as number) - r0;
    const row = [1, x, x * x];
    const w = v * v;
    for (let i = 0; i < 3; i++) {
      const ai = ata[i] as number[];
      for (let j = 0; j < 3; j++)
        ai[j] = (ai[j] as number) + w * (row[i] as number) * (row[j] as number);
      atb[i] = (atb[i] as number) + w * (row[i] as number) * Math.log(v);
    }
  }
  const coef = solve(ata, atb);
  const vertex =
    coef && (coef[2] as number) < 0 ? -(coef[1] as number) / (2 * (coef[2] as number)) : 0;
  const lo = (r[from] as number) - r0;
  const hi = (r[to] as number) - r0;
  const radius = r0 + Math.max(lo, Math.min(hi, vertex));
  const step = n > 1 ? ((r[n - 1] as number) - (r[0] as number)) / (n - 1) : 1;
  /** Where the side falls to half; null when it turns up again, or the profile ends, before. */
  const cross = (inside: number, outside: number) => {
    const yi = y[inside] as number;
    const yo = y[outside];
    if (yo === undefined || yo > half) return null;
    const t = yi === yo ? 0 : (yi - half) / (yi - yo);
    return (r[inside] as number) + t * ((r[outside] as number) - (r[inside] as number));
  };
  const left = cross(a, a - 1);
  const right = cross(b, b + 1);
  return {
    radius,
    height,
    fwhm: left !== null && right !== null ? right - left : null,
    area: sw * step,
    snr: Infinity,
  };
}

/**
 * Distance from the top at index i outwards to where the peak has fallen to half, passing over
 * noise, or to its lowest point when a higher peak comes first.
 */
function outerHalfWidth(r: Float64Array, y: Float64Array, i: number): number {
  const top = y[i] as number;
  let lowest = i;
  for (let k = i + 1; k < y.length; k++) {
    const v = y[k] as number;
    if (v > top) break;
    if (v < (y[lowest] as number)) lowest = k;
    if (v <= top / 2) break;
  }
  // No ring is counted as narrower than two points in all (see minWidthSteps below).
  return Math.max((r[lowest] as number) - (r[i] as number), (r[1] as number) - (r[0] as number));
}

/** Rings found automatically in a background-subtracted profile, from the centre outwards. */
export function findRings(
  r: Float64Array,
  y: Float64Array,
  options: RingSearchOptions,
): RingPeak[] {
  const start = r.findIndex((v) => v >= options.rMin);
  if (start < 0 || r.length - start < 5) return [];
  const rr = r.subarray(start);
  const yy = y.subarray(start);
  const peaks = detectPeaks(rr, yy, {
    prominencePercent: options.prominencePercent,
    minSeparationDeg: 0,
    minSnr: options.minSnr,
    minWidthSteps: 2,
  });
  const rings: RingPeak[] = [];
  const recorded = options.recorded?.subarray(start);
  /** Mean of the three points about index i, which halves the noise of one. */
  const around = (v: Float64Array, i: number) =>
    ((v[i - 1] ?? 0) + (v[i] ?? 0) + (v[i + 1] ?? 0)) / 3;
  for (const p of peaks) {
    if (recorded && around(recorded, p.index) < 0.3 * around(yy, p.index)) continue;
    const ring = measureRing(rr, yy, p.index);
    // See "The start of the profile" above.
    const inner = (rr[p.index] as number) - (rr[0] as number);
    if (ring && inner >= 2.5 * outerHalfWidth(rr, yy, p.index)) rings.push({ ...ring, snr: p.snr });
  }
  return rings;
}
