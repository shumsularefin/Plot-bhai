import { savitzkyGolayDerivative } from '../xrd/process/savitzkyGolay';
import { DEFAULT_CO2_RANGE } from './process';

/*
 * How alike two spectra are: the Pearson correlation coefficient r of their values on a shared
 * wavenumber grid, and of their first derivatives. r does not depend on the scale or a constant
 * offset of either spectrum; the derivative also ignores a slowly varying baseline. The region of
 * atmospheric CO₂ is left out. A high r says that the curves have the same shape, not that the
 * samples are the same substance, and mixtures lower it.
 */

export interface Curve {
  wavenumber: Float64Array;
  absorbance: Float64Array;
}

export interface MatchScore {
  /** Pearson r of the spectra, −1 to 1. */
  spectrum: number;
  /** Pearson r of the first derivatives. */
  derivative: number;
  /** The range compared, cm⁻¹. */
  fromCm: number;
  toCm: number;
}

/** Grid step, cm⁻¹: the common 4 cm⁻¹ resolution, so finer noise is averaged out (own choice). */
const STEP_CM = 4;
/** Savitzky–Golay window of the derivative, points on that grid (own choice), quadratic. */
const WINDOW = 7;
/** Fewest grid points compared: 400 cm⁻¹ (own choice); a shorter overlap is refused. */
const FEWEST = 100;

/** Mean of the points within half a step of each grid position, or interpolation where there are none. */
function resample(curve: Curve, grid: Float64Array): Float64Array {
  const { wavenumber: x, absorbance: y } = curve;
  let i = 0;
  return grid.map((v) => {
    while (i < x.length && (x[i] as number) < v - STEP_CM / 2) i++;
    let sum = 0;
    let count = 0;
    for (let j = i; j < x.length && (x[j] as number) <= v + STEP_CM / 2; j++) {
      sum += y[j] as number;
      count++;
    }
    if (count > 1) return sum / count;
    const j = Math.max(1, Math.min(x.length - 1, i));
    const x0 = x[j - 1] as number;
    const t = (v - x0) / ((x[j] as number) - x0);
    return (y[j - 1] as number) + t * ((y[j] as number) - (y[j - 1] as number));
  });
}

/** Pearson correlation coefficient; NaN when either list is constant. */
export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += (a[i] as number) / n;
    mb += (b[i] as number) / n;
  }
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    const p = (a[i] as number) - ma;
    const q = (b[i] as number) - mb;
    ab += p * q;
    aa += p * p;
    bb += q * q;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : NaN;
}

/**
 * Compares two absorbance-like spectra (increasing cm⁻¹) between two wavenumbers, or over all they
 * share. Null when they share less than 400 cm⁻¹ of data there or either is flat.
 */
export function matchSpectra(
  sample: Curve,
  reference: Curve,
  fromCm = -Infinity,
  toCm = Infinity,
): MatchScore | null {
  const ends = [sample, reference].map((c) => [
    c.wavenumber[0] ?? Infinity,
    c.wavenumber[c.wavenumber.length - 1] ?? -Infinity,
  ]);
  const lo = Math.max(fromCm, ...ends.map((e) => e[0] as number));
  const hi = Math.min(toCm, ...ends.map((e) => e[1] as number));
  const size = Math.floor((hi - lo) / STEP_CM) + 1;
  if (!(size >= FEWEST)) return null;
  const grid = Float64Array.from({ length: size }, (_, i) => lo + i * STEP_CM);
  const a = resample(sample, grid);
  const b = resample(reference, grid);
  const keep: number[] = [];
  grid.forEach((v, i) => {
    if (v < DEFAULT_CO2_RANGE.fromCm || v > DEFAULT_CO2_RANGE.toCm) keep.push(i);
  });
  if (keep.length < FEWEST) return null;
  const pick = (y: Float64Array) => keep.map((i) => y[i] as number);
  const slope = (y: Float64Array) => pick(savitzkyGolayDerivative(y, WINDOW, 2, 1, STEP_CM));
  const spectrum = pearson(pick(a), pick(b));
  const derivative = pearson(slope(a), slope(b));
  if (!Number.isFinite(spectrum) || !Number.isFinite(derivative)) return null;
  return { spectrum, derivative, fromCm: lo, toCm: grid[size - 1] as number };
}
