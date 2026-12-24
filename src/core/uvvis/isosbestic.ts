import { localNoise } from '../xrd/peaks/noise';
import { savitzkyGolay } from '../xrd/process/savitzkyGolay';
import { interpolateOnto } from './tauc';

/*
 * Isosbestic points of a series (a reaction followed over time, or a titration): wavelengths where
 * every spectrum has the same absorbance. When one absorbing species turns into another in a cell of
 * constant path and total concentration, A(λ) = b[ε₁c₁ + ε₂(c − c₁)] does not depend on c₁ where
 * ε₁ = ε₂ (IUPAC Gold Book, "isosbestic point", doi:10.1351/goldbook.I03310). Here the difference
 * of each spectrum from the first one, D_k(λ) = A_k − A_1, is searched for sign changes, and the
 * crossings of all the spectra are compared: one shared crossing is an isosbestic point, a crossing
 * that wanders is not.
 */

/** A crossing counts only when the difference rises this many noise levels on both sides (own choice). */
const CLEAR = 5;
/** A spectrum is used only when it differs from the first by more than this many noise levels (own choice). */
const CHANGED = 10;
/** Crossings of the other spectra are looked for within this distance of the main one, nm (own choice). */
const SEARCH_NM = 20;
/** Crossings within ± this of their mean are one isosbestic point, nm (own choice). */
export const ISOSBESTIC_TOLERANCE_NM = 2;
/** Below this share of the highest absorbance nothing absorbs, so equal values mean nothing (own choice). */
const ABSORBING = 0.03;
/** Points of the smoothing window on the difference spectra (cubic). */
const WINDOW = 11;

export interface IsosbesticPoint {
  /** Mean of the crossings, nm. */
  wavelengthNm: number;
  /** Half the distance between the lowest and the highest crossing, nm. */
  halfRangeNm: number;
  /** Mean absorbance of all spectra there, and its standard deviation. */
  absorbance: number;
  absorbanceSd: number;
  /** Spectra that cross there, of those that changed enough to be compared. */
  crossing: number;
  compared: number;
  /** True when every compared spectrum crosses within the tolerance. */
  shared: boolean;
}

export type IsosbesticResult =
  | { ok: true; points: IsosbesticPoint[]; compared: number }
  | { ok: false; reason: 'few-spectra' | 'no-overlap' | 'no-change' };

export interface SeriesSpectrum {
  wavelengthNm: Float64Array;
  absorbance: Float64Array;
}

/** Zero crossings of d that are clear of the noise on both sides, with linear interpolation. */
function crossings(x: Float64Array, d: Float64Array, threshold: number): number[] {
  const found: number[] = [];
  let side = 0;
  let zero = NaN;
  for (let i = 0; i < d.length; i++) {
    const v = d[i] as number;
    const before = d[i - 1];
    if (before !== undefined && before !== 0 && before > 0 !== v > 0)
      zero =
        (x[i - 1] as number) + (((x[i] as number) - (x[i - 1] as number)) * before) / (before - v);
    if (Math.abs(v) < threshold) continue;
    const now = Math.sign(v);
    if (side !== 0 && now !== side && Number.isFinite(zero)) found.push(zero);
    side = now;
  }
  return found;
}

/**
 * The isosbestic points of three or more spectra, in the order of the series, on increasing
 * wavelengths (nm). Candidates are the crossings of the spectrum that changed most. A candidate
 * that not every spectrum shares within ± ISOSBESTIC_TOLERANCE_NM is returned with shared false.
 */
export function isosbesticPoints(series: readonly SeriesSpectrum[]): IsosbesticResult {
  const first = series[0];
  if (!first || series.length < 3) return { ok: false, reason: 'few-spectra' };
  const from = Math.max(...series.map((s) => s.wavelengthNm[0] as number));
  const to = Math.min(...series.map((s) => s.wavelengthNm[s.wavelengthNm.length - 1] as number));
  const x = first.wavelengthNm.filter((w) => w >= from && w <= to);
  if (x.length < 2 * WINDOW) return { ok: false, reason: 'no-overlap' };
  const values = series.map((s) => interpolateOnto(s.wavelengthNm, s.absorbance, x));
  if (values.some((a) => a.some((v) => !Number.isFinite(v))))
    return { ok: false, reason: 'no-overlap' };
  const reference = values[0] as Float64Array;
  const differences = values.slice(1).flatMap((a) => {
    const raw = a.map((v, i) => v - (reference[i] as number));
    const noise = Math.max(...localNoise(raw));
    const d = savitzkyGolay(raw, WINDOW, 3);
    const size = d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    // The floor of 1 % keeps rounding in noise-free data from counting as a crossing.
    const threshold = Math.max(CLEAR * noise, 0.01 * size);
    return size > CHANGED * noise && size > 1e-6
      ? [{ size, found: crossings(x, d, threshold) }]
      : [];
  });
  if (differences.length < 2) return { ok: false, reason: 'no-change' };
  const top = values.reduce((m, a) => a.reduce((t, v) => Math.max(t, v), m), 0);
  const main = differences.reduce((a, b) => (b.size > a.size ? b : a));
  const points: IsosbesticPoint[] = [];
  for (const candidate of main.found) {
    const hits = differences.flatMap((d) => {
      const near = d.found
        .filter((w) => Math.abs(w - candidate) <= SEARCH_NM)
        .sort((a, b) => Math.abs(a - candidate) - Math.abs(b - candidate))[0];
      return near === undefined ? [] : [near];
    });
    const wavelengthNm = hits.reduce((s, w) => s + w, 0) / hits.length;
    const halfRangeNm = (Math.max(...hits) - Math.min(...hits)) / 2;
    const at = values.map((a) => interpolateOnto(x, a, Float64Array.of(wavelengthNm))[0] as number);
    const absorbance = at.reduce((s, v) => s + v, 0) / at.length;
    if (absorbance < ABSORBING * top) continue;
    points.push({
      wavelengthNm,
      halfRangeNm,
      absorbance,
      absorbanceSd: Math.sqrt(at.reduce((s, v) => s + (v - absorbance) ** 2, 0) / (at.length - 1)),
      crossing: hits.length,
      compared: differences.length,
      shared: hits.length === differences.length && halfRangeNm <= ISOSBESTIC_TOLERANCE_NM,
    });
  }
  return { ok: true, points, compared: differences.length };
}
