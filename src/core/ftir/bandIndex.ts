import { lowerBoundIndex } from '../xrd/peaks/search';
import { interpolate } from './bands';

/*
 * The ratio of two bands (a band index, for example the carbonyl index) and what follows from it, with
 * the uncertainty that the noise of the spectrum gives. Every measure used here is a weighted sum of
 * the data, M = Σ wᵢ Aᵢ, so σ²(M) = Σ wᵢ² σᵢ² with σᵢ the noise at point i, and for the ratio
 * r = M₁/M₂: (σ_r/r)² = (σ₁/M₁)² + (σ₂/M₂)². The choice of the ranges and of the baseline adds more than this.
 */

export type BandMeasure = 'area' | 'height';
/** 'ends': above the straight line joining the range ends; 'zero': above zero of the processed spectrum. */
export type BandBaseline = 'ends' | 'zero';

export interface MeasuredBand {
  value: number;
  /** Standard uncertainty from the noise alone. */
  sigma: number;
  /** Position of the highest point above the baseline, cm⁻¹. */
  peakCm: number;
}

/** Weights of the two data points that linear interpolation at xi uses. */
function at(x: Float64Array, xi: number): [number, number][] {
  const j = Math.min(x.length - 1, Math.max(1, lowerBoundIndex(x, xi)));
  const x0 = x[j - 1] as number;
  const t = (xi - x0) / ((x[j] as number) - x0);
  return [
    [j - 1, 1 - t],
    [j, t],
  ];
}

/**
 * Area (trapezoid rule, absorbance × cm⁻¹) or height of the band between two wavenumbers (either
 * order, cm⁻¹) on increasing x, with its uncertainty from `noise` (standard deviation per point).
 * Null outside the data.
 */
export function measureBand(
  x: Float64Array,
  a: Float64Array,
  noise: Float64Array,
  fromCm: number,
  toCm: number,
  measure: BandMeasure,
  baseline: BandBaseline,
): MeasuredBand | null {
  const lo = Math.min(fromCm, toCm);
  const hi = Math.max(fromCm, toCm);
  const yLo = interpolate(x, a, lo);
  const yHi = interpolate(x, a, hi);
  if (!(hi > lo) || !Number.isFinite(yLo) || !Number.isFinite(yHi)) return null;
  const line = (v: number) =>
    baseline === 'zero' ? 0 : yLo + ((yHi - yLo) * (v - lo)) / (hi - lo);
  // The points used: the two interpolated ends and the data between them.
  const nodes: { v: number; y: number; parts: [number, number][] }[] = [
    { v: lo, y: yLo, parts: at(x, lo) },
  ];
  for (let i = lowerBoundIndex(x, lo); i < x.length && (x[i] as number) < hi; i++)
    if ((x[i] as number) > lo)
      nodes.push({ v: x[i] as number, y: a[i] as number, parts: [[i, 1]] });
  nodes.push({ v: hi, y: yHi, parts: at(x, hi) });
  let top = 0;
  for (let k = 1; k < nodes.length; k++) {
    const q = nodes[k] as (typeof nodes)[number];
    const p = nodes[top] as (typeof nodes)[number];
    if (q.y - line(q.v) > p.y - line(p.v)) top = k;
  }
  const weights = nodes.map((node, k) => {
    if (measure === 'height') return k === top ? 1 : 0;
    const before = nodes[k - 1]?.v ?? node.v;
    const after = nodes[k + 1]?.v ?? node.v;
    return (after - before) / 2;
  });
  if (baseline === 'ends') {
    // Less the straight line: its area is (yLo + yHi)(hi − lo)/2, its height at v is interpolated.
    const last = nodes.length - 1;
    const t = ((nodes[top] as (typeof nodes)[number]).v - lo) / (hi - lo);
    (weights[0] as number) -= measure === 'area' ? (hi - lo) / 2 : 1 - t;
    (weights[last] as number) -= measure === 'area' ? (hi - lo) / 2 : t;
  }
  let value = 0;
  const perPoint = new Map<number, number>();
  nodes.forEach((node, k) => {
    const w = weights[k] as number;
    value += w * node.y;
    for (const [i, part] of node.parts) perPoint.set(i, (perPoint.get(i) ?? 0) + w * part);
  });
  let variance = 0;
  for (const [i, w] of perPoint) variance += (w * (noise[i] as number)) ** 2;
  return { value, sigma: Math.sqrt(variance), peakCm: (nodes[top] as (typeof nodes)[number]).v };
}

export interface BandRatio {
  value: number;
  sigma: number;
  /** False when the numerator is not more than 3 times its noise, so the band is not seen. */
  detected: boolean;
}

/** M₁/M₂ with its uncertainty; null when the reference band is not more than 3 times its noise. */
export function bandRatio(band: MeasuredBand, reference: MeasuredBand): BandRatio | null {
  if (!(reference.value > 3 * reference.sigma) || !(reference.value > 0)) return null;
  const value = band.value / reference.value;
  return {
    value,
    sigma: Math.hypot(band.sigma, value * reference.sigma) / reference.value,
    detected: band.value > 3 * band.sigma,
  };
}

/**
 * Degree of conversion in percent, 100·(1 − r/r₀): the share of the reacting group that is gone,
 * with r its band ratio now and r₀ that of the unreacted sample (L. G. P. Moraes et al., J. Appl.
 * Oral Sci. 16 (2008) 145, doi:10.1590/S1678-77572008000200012, for methacrylates). Null when r₀ is not positive.
 */
export function conversion(
  ratio: BandRatio,
  unreacted: BandRatio,
): { percent: number; sigma: number } | null {
  if (!unreacted.detected || !(unreacted.value > 0)) return null;
  const share = ratio.value / unreacted.value;
  return {
    percent: 100 * (1 - share),
    sigma: (100 * Math.hypot(ratio.sigma, share * unreacted.sigma)) / unreacted.value,
  };
}

/** A published band index: which two bands, how they are measured, and what its number means. */
export interface IndexPreset {
  id: string;
  name: string;
  band: [number, number];
  reference: [number, number];
  measure: BandMeasure;
  baseline: BandBaseline;
  conversion: boolean;
  /** What it says and how far it can be trusted, in plain words. */
  note: string;
  source: string;
}

/**
 * Wavenumbers as given by the source. Where the source names a single wavenumber for a height, the
 * highest point within ± 10 cm⁻¹ of it is used (this site's choice, since band maxima shift a little).
 */
export const INDEX_PRESETS: readonly IndexPreset[] = [
  {
    id: 'carbonyl-saub',
    name: 'Carbonyl index of polyethylene or polypropylene (SAUB)',
    band: [1650, 1850],
    reference: [1420, 1500],
    measure: 'area',
    baseline: 'zero',
    conversion: false,
    note: 'Area of the carbonyl band over the area of the CH₂ scissoring band: it grows as the polymer oxidises. The source takes a flat baseline from an empty region, so switch on a baseline in the Clean step. Values from other definitions of the carbonyl index cannot be compared with it.',
    source:
      'J. Almond et al., e-Polymers 20 (2020) 369, doi:10.1515/epoly-2020-0041, equation 1 (specified area under band)',
  },
  {
    id: 'methacrylate-conversion',
    name: 'Degree of conversion of an aromatic dimethacrylate resin',
    band: [1628, 1648],
    reference: [1598, 1618],
    measure: 'height',
    baseline: 'zero',
    conversion: true,
    note: 'The C=C band at 1638 cm⁻¹ against the aromatic band at 1608 cm⁻¹, compared with the uncured resin. It needs a resin with an aromatic ring; the two bands overlap a little, which adds an error that the ± does not include.',
    source:
      'L. G. P. Moraes et al., J. Appl. Oral Sci. 16 (2008) 145, doi:10.1590/S1678-77572008000200012',
  },
  {
    id: 'cellulose-tci',
    name: 'Cellulose: total crystallinity index (A1372/A2900)',
    band: [1362, 1382],
    reference: [2890, 2910],
    measure: 'height',
    baseline: 'zero',
    conversion: false,
    note: 'A relative number for comparing celluloses measured the same way, not a crystalline fraction. Hemicellulose, lignin and water change it.',
    source:
      'M. L. Nelson and R. T. O’Connor, J. Appl. Polym. Sci. 8 (1964) 1325, doi:10.1002/app.1964.070080323',
  },
  {
    id: 'cellulose-loi',
    name: 'Cellulose: lateral order index (A1430/A897)',
    band: [1420, 1440],
    reference: [887, 907],
    measure: 'height',
    baseline: 'zero',
    conversion: false,
    note: 'Follows the share of cellulose I: it falls when cellulose I turns into cellulose II or becomes amorphous. A relative number, not a crystalline fraction. The band at 897 cm⁻¹ is weak, so the baseline matters.',
    source:
      'I. Spiridon et al., BioResources 6 (2011) 400, doi:10.15376/biores.6.1.400-413 (the ratio goes back to R. T. O’Connor et al., 1958)',
  },
];
