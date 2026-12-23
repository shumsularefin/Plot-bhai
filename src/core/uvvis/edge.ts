/*
 * Is there an absorption edge in a spectrum at all? A straight stretch, and so a Tauc intercept,
 * can be found in almost any curve, also in a solvent blank or in noise. Two tests decide, before
 * a band gap is given from a region that nobody chose by hand:
 *
 * 1. Featureless background. An edge is a change of regime: little absorption below it, much more
 *    above. A blank, a substrate far from its own edge, or pure scattering has no such change; it
 *    is one smooth law over the whole range. S(E) is fitted by least squares with a + b·E^m, for
 *    m = −1 (a straight line in wavelength), 0 (ln E) and up to 4 (Rayleigh scattering, ∝ λ⁻⁴).
 *    There is no edge when the best of these leaves nothing to explain. The noise has its own
 *    share in both the variance of S and the residual, so σ² is taken off each: the law must leave
 *    at most 0.2 % of the variance that is not noise, give or take a quarter of σ² for the
 *    uncertainty of the noise estimate. A spectrum that varies by less than its noise has no edge
 *    either. (A plain limit such as "residual below 3σ" would not do: over hundreds of points a
 *    shape of 2σ is plain to see, and the slow onset of an indirect gap leaves no more than that.)
 *    An edge below the measured range also counts as none, since no transparent region was measured.
 * 2. Band. Above an edge the absorption stays, because there are states at every higher energy; an
 *    absorption band (a dye, a plasmon) falls back. The curve is taken for a band when, above the
 *    fit region, it returns to less than a quarter of the height it reached.
 *
 * The noise is estimated robustly from second differences, σ = 1.4826·median|S(i−h) − 2S(i) +
 * S(i+h)| / √6, with h = n/50 points so that smoothing (which correlates neighbours) does not hide
 * it, and not below step/√12 for values rounded to a step.
 *
 * The limits are my own choice. tests/uvvis-edge.test.ts holds them against blanks, scattering and
 * bands, and against direct and indirect edges with noise and measured spectra.
 */

/** Largest share of the variance of S that a featureless spectrum leaves unexplained. */
const UNEXPLAINED_MAX = 0.002;
/** Uncertainty allowed for the estimated noise variance, as a fraction of it. */
const NOISE_VARIANCE_MARGIN = 0.25;
/** A curve that returns below this fraction of its height above the fit region is a band. */
const BAND_RETURN = 0.25;

export type NoEdgeReason = 'featureless' | 'band';

const median = (values: number[]): number =>
  values.sort((a, b) => a - b)[values.length >> 1] ?? NaN;

function finitePoints(energyEv: Float64Array, signal: Float64Array) {
  const e: number[] = [];
  const s: number[] = [];
  for (let i = 0; i < energyEv.length; i++) {
    const x = energyEv[i] as number;
    const y = signal[i] as number;
    if (x > 0 && Number.isFinite(x) && Number.isFinite(y)) {
      e.push(x);
      s.push(y);
    }
  }
  return { e, s };
}

/** Noise of evenly sampled values from second differences (see the header); 0 for a smooth curve. */
function noiseOf(s: readonly number[]): number {
  const h = Math.max(1, Math.round(s.length / 50));
  const second: number[] = [];
  for (let i = h; i < s.length - h; i++)
    second.push(Math.abs((s[i - h] as number) - 2 * (s[i] as number) + (s[i + h] as number)));
  let step = Infinity;
  for (let i = 1; i < s.length; i++) {
    const d = Math.abs((s[i] as number) - (s[i - 1] as number));
    if (d > 0 && d < step) step = d;
  }
  const rounding = Number.isFinite(step) ? step / Math.sqrt(12) : 0;
  return Math.max((1.4826 * median(second)) / Math.sqrt(6), rounding);
}

export interface FeaturelessFit {
  /** Share of the variance of S beyond noise that the best law a + b·E^m leaves; 0 when S is noise. */
  unexplained: number;
  /** True when that is no more than a featureless spectrum may leave. */
  featureless: boolean;
  /** The exponent m of that law; 0 stands for ln E. */
  m: number;
}

/** The best single smooth law through the whole spectrum. Null with fewer than 10 points. */
export function featurelessFit(
  energyEv: Float64Array,
  signal: Float64Array,
): FeaturelessFit | null {
  const { e, s } = finitePoints(energyEv, signal);
  const n = e.length;
  if (n < 10) return null;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const total = s.reduce((a, v) => a + (v - mean) ** 2, 0);
  // Differences at the last digits of the numbers are not a shape.
  const digits = 1e-12 * Math.max(...s.map(Math.abs));
  if (!(total > n * digits ** 2)) return { unexplained: 0, featureless: true, m: 0 };
  let best = { rss: total, m: 0 };
  for (let k = -4; k <= 16; k++) {
    const m = k / 4;
    const g = e.map((v) => (m === 0 ? Math.log(v) : v ** m));
    const gMean = g.reduce((a, b) => a + b, 0) / n;
    let gg = 0;
    let gs = 0;
    for (let i = 0; i < n; i++) {
      gg += ((g[i] as number) - gMean) ** 2;
      gs += ((g[i] as number) - gMean) * ((s[i] as number) - mean);
    }
    const b = gg > 0 ? gs / gg : 0;
    let rss = 0;
    for (let i = 0; i < n; i++)
      rss += ((s[i] as number) - mean - b * ((g[i] as number) - gMean)) ** 2;
    if (rss < best.rss) best = { rss, m };
  }
  const noise = noiseOf(s) ** 2;
  const margin = NOISE_VARIANCE_MARGIN * noise;
  const shape = total / n - noise;
  if (shape <= margin) return { unexplained: 0, featureless: true, m: best.m };
  const left = Math.max(0, best.rss / (n - 3) - noise);
  return {
    unexplained: left / shape,
    featureless: left <= UNEXPLAINED_MAX * shape + margin,
    m: best.m,
  };
}

/**
 * Lowest height the curve returns to above `fromEv`, as a fraction of the height it had reached.
 * Heights below 5 times the noise are not counted: wiggles of the background are not bands.
 */
export function returnAbove(energyEv: Float64Array, signal: Float64Array, fromEv: number): number {
  const { e, s } = finitePoints(energyEv, signal);
  // A median over 5 points, so that one bad point is not taken for the end of a band.
  const smooth = s.map((_, i) => median(s.slice(Math.max(0, i - 2), i + 3)));
  const start = e.findIndex((v) => v >= fromEv);
  if (start < 0) return 1;
  const base = Math.min(...smooth.slice(0, start + 1));
  const least = 5 * noiseOf(s);
  let top = -Infinity;
  let lowest = 1;
  for (let i = start; i < smooth.length; i++) {
    top = Math.max(top, smooth[i] as number);
    if (top - base > least)
      lowest = Math.min(lowest, ((smooth[i] as number) - base) / (top - base));
  }
  return lowest;
}

/**
 * Why a band gap must not be read from this spectrum, or null when it has an edge. `region` is the
 * suggested fit region; without one only the first test is made.
 */
export function noEdgeReason(
  energyEv: Float64Array,
  signal: Float64Array,
  region: readonly [number, number] | null,
): NoEdgeReason | null {
  if (featurelessFit(energyEv, signal)?.featureless) return 'featureless';
  if (region && returnAbove(energyEv, signal, region[0]) < BAND_RETURN) return 'band';
  return null;
}
