/*
 * Warren–Averbach separation of size and strain from two or more orders of a reflection.
 *
 * B. E. Warren and B. L. Averbach, J. Appl. Phys. 21 (1950) 595–599: the Fourier coefficients of
 * the sample profile on a scale of s = 1/d = 2 sin θ/λ (Å⁻¹) are a product of a size part, the
 * same for every order, and a strain part that grows with the order:
 *   ln A(L, s) = ln A_S(L) − 2π² L² ⟨ε²(L)⟩ s²,          L the length along the normal (Å).
 *
 * The fitted peaks are Voigt functions, whose Fourier coefficients are known exactly,
 *   A(L) = exp(−2 β_L L − π β_G² L²),
 * with β_L and β_G the Lorentzian and Gaussian integral breadths in s. Then
 *   - Stokes' division of the coefficients by those of the instrument is
 *     β_L = β_L,obs − β_L,inst  and  β_G² = β_G,obs² − β_G,inst²;
 *   - the Warren–Averbach plot is two straight lines against s²,
 *     β_L = β_SL + m_L s²,   β_G² = β_SG² + m_G s²,
 * the "double-Voigt" form of the method: D. Balzar and H. Ledbetter, J. Appl. Cryst. 26 (1993)
 * 97–103; D. Balzar, J. Res. NIST 98 (1993) 321–353. It has no truncation or background errors of its
 * own, but it can be no better than the fitted peak shape.
 *
 * Results:
 *   area-weighted (mean column) size  D_A = −1/(dA_S/dL at L = 0) = 1/(2 β_SL)
 *   volume-weighted size              D_V = 1/β_S,  β_S = β_SG exp(−k²)/erfc(k), k = β_SL/(√π β_SG)
 *   strain                            ⟨ε²(L)⟩ = m_G/(2π) + m_L/(π² L),  quoted at L = D_V/2.
 * When β_SL < √(π/2) β_SG, A_S curves down at the start (the "hook" effect), which no
 * distribution of sizes can do. As usual D_A is then taken from the steepest slope of A_S, where the curve
 * becomes straight.
 */

import { areaEta, splitVoigt } from '../instrument/voigt';
import type { Estimate } from './methods';

const DEG = Math.PI / 180;

/** Integral breadth over FWHM of a Lorentzian and of a Gaussian. */
const LORENTZ_BREADTH = Math.PI / 2;
const GAUSS_BREADTH = Math.sqrt(Math.PI / Math.LN2) / 2;

/** One order of the family. Angles and widths in degrees 2θ. */
export interface OrderPeak {
  hkl: readonly [number, number, number];
  twoTheta: number;
  fwhm: number;
  fwhmSigma: number;
  /** Lorentzian share of the height of the fitted pseudo-Voigt, 0 to 1 (profiles.ts). */
  eta: number;
  etaSigma: number;
  instrument: number;
  instrumentSigma: number;
  instrumentEta: number;
}

export interface WarrenAverbach {
  /** Area- and volume-weighted sizes, nm. */
  areaSize: Estimate;
  volumeSize: Estimate;
  /** Root-mean-square strain at L = D_V/2, dimensionless; null when the orders show none. */
  strain: Estimate | null;
  /** Size breadths β_SL, β_SG (Å⁻¹) and the strain slopes m_L, m_G. */
  sizeLorentz: number;
  sizeGauss: number;
  strainLorentz: number;
  strainGauss: number;
  /** A_S curves down at the start, so D_A is from the steepest slope. */
  hook: boolean;
  orders: { hkl: readonly [number, number, number]; s2: number; lorentz: number; gauss2: number }[];
  notes: string[];
}

export type WarrenAverbachOutcome =
  { ok: true; result: WarrenAverbach } | { ok: false; reason: string };

/** erfc(x) e^{x²} for x ≥ 0 (continued series below 2, asymptotic continued fraction above). */
function scaledErfc(x: number): number {
  if (x < 2) {
    // erf(x) = 2/√π · e^{−x²} Σ 2ⁿ x^{2n+1} / (1·3·…·(2n+1))
    let term = x;
    let sum = x;
    for (let n = 1; n < 80; n++) {
      term *= (2 * x * x) / (2 * n + 1);
      sum += term;
    }
    return Math.exp(x * x) - (2 / Math.sqrt(Math.PI)) * sum;
  }
  let fraction = 0;
  for (let n = 60; n > 0; n--) fraction = n / 2 / (x + fraction);
  return 1 / (Math.sqrt(Math.PI) * (x + fraction));
}

/** Integral breadth of a Voigt from its Lorentzian and Gaussian integral breadths. */
export function voigtBreadth(lorentz: number, gauss: number): number {
  if (gauss <= 1e-9 * lorentz) return lorentz;
  return gauss / scaledErfc(lorentz / (Math.sqrt(Math.PI) * gauss));
}

/** Non-negative straight line y = a + m x: a negative part is set to zero and the other refitted. */
function nonNegativeLine(
  x: readonly number[],
  y: readonly number[],
  w: readonly number[],
): { a: number; m: number; clipped: 'a' | 'm' | null } {
  const sum = (f: (i: number) => number) => x.reduce((t, _, i) => t + (w[i] as number) * f(i), 0);
  const s0 = sum(() => 1);
  const xBar = sum((i) => x[i] as number) / s0;
  const yBar = sum((i) => y[i] as number) / s0;
  const sxx = sum((i) => ((x[i] as number) - xBar) ** 2);
  const m = sum((i) => ((x[i] as number) - xBar) * ((y[i] as number) - yBar)) / sxx;
  const a = yBar - m * xBar;
  if (m < 0) return { a: Math.max(0, yBar), m: 0, clipped: 'm' };
  if (a < 0)
    return {
      a: 0,
      m: Math.max(
        0,
        sum((i) => (x[i] as number) * (y[i] as number)) / sum((i) => (x[i] as number) ** 2),
      ),
      clipped: 'a',
    };
  return { a, m, clipped: null };
}

/** Lorentzian breadth and squared Gaussian breadth of the sample profile, in s (Å⁻¹, Å⁻²). */
function sampleBreadths(p: OrderPeak, wavelength: number) {
  const theta = (p.twoTheta * DEG) / 2;
  const toS = (Math.cos(theta) * DEG) / wavelength;
  const seen = splitVoigt(p.fwhm, areaEta(p.eta));
  const own = splitVoigt(p.instrument, areaEta(p.instrumentEta));
  const g2 = (seen.gaussian ** 2 - own.gaussian ** 2) * (GAUSS_BREADTH * toS) ** 2;
  return {
    s2: ((2 * Math.sin(theta)) / wavelength) ** 2,
    lorentz: (seen.lorentzian - own.lorentzian) * LORENTZ_BREADTH * toS,
    gauss2: g2,
  };
}

/** D_A (Å) from the size coefficients, with the hook correction of the header. */
function areaWeighted(lorentz: number, gauss: number): { size: number; hook: boolean } {
  const steep = Math.sqrt(2 * Math.PI) * gauss;
  if (2 * lorentz >= steep) return { size: 1 / (2 * lorentz), hook: false };
  const at = (steep - 2 * lorentz) / (2 * Math.PI * gauss ** 2);
  const value = Math.exp(-2 * at * lorentz - Math.PI * (at * gauss) ** 2);
  return { size: 1 / (steep * value), hook: true };
}

const NM = 0.1;

interface Solved extends Omit<WarrenAverbach, 'areaSize' | 'volumeSize' | 'strain' | 'notes'> {
  area: number;
  volume: number;
  strain2: number;
  clipped: { lorentz: 'a' | 'm' | null; gauss: 'a' | 'm' | null };
}

function solveOrders(
  peaks: readonly OrderPeak[],
  wavelength: number,
  weights: { lorentz: readonly number[]; gauss: readonly number[] },
): Solved {
  const parts = peaks.map((p) => sampleBreadths(p, wavelength));
  const s2 = parts.map((p) => p.s2);
  const l = nonNegativeLine(
    s2,
    parts.map((p) => p.lorentz),
    weights.lorentz,
  );
  const g = nonNegativeLine(
    s2,
    parts.map((p) => p.gauss2),
    weights.gauss,
  );
  const gauss = Math.sqrt(g.a);
  const area = areaWeighted(l.a, gauss);
  const volume = 1 / voigtBreadth(l.a, gauss);
  return {
    sizeLorentz: l.a,
    sizeGauss: gauss,
    strainLorentz: l.m,
    strainGauss: g.m,
    hook: area.hook,
    area: area.size,
    volume,
    strain2: g.m / (2 * Math.PI) + (2 * l.m) / (Math.PI ** 2 * volume),
    clipped: { lorentz: l.clipped, gauss: g.clipped },
    orders: parts.map((p, i) => ({ hkl: (peaks[i] as OrderPeak).hkl, ...p })),
  };
}

/**
 * Size and strain from the orders of one reflection family (wavelength in Å). Uncertainties are
 * propagated numerically from those of the fitted width and η and of the instrument width; with three or
 * more orders they are widened by the scatter about the lines. Refuses, with the reason, fewer
 * than two orders, orders too close together, and peaks that are no wider than the instrument.
 */
export function warrenAverbach(
  peaks: readonly OrderPeak[],
  wavelength: number,
): WarrenAverbachOutcome {
  if (peaks.length < 2)
    return { ok: false, reason: 'Two orders of the same reflection are needed.' };
  const narrow = peaks.find((p) => p.instrument >= 0.8 * p.fwhm);
  if (narrow)
    return {
      ok: false,
      reason: `The peak at ${narrow.twoTheta.toFixed(2)}° is hardly wider than the instrument (${Math.round((100 * narrow.instrument) / narrow.fwhm)} % of its width), so no sample profile can be recovered.`,
    };
  const s2 = peaks.map((p) => Math.sin((p.twoTheta * DEG) / 2) ** 2);
  if (Math.max(...s2) < 1.5 * Math.min(...s2))
    return { ok: false, reason: 'The orders are too close together to separate size from strain.' };

  const inputs = ['fwhm', 'eta', 'instrument'] as const;
  const sigmaOf = (p: OrderPeak, key: (typeof inputs)[number]) => {
    const s = key === 'fwhm' ? p.fwhmSigma : key === 'eta' ? p.etaSigma : p.instrumentSigma;
    return Number.isFinite(s) ? Math.abs(s) : 0;
  };
  const nudged = (p: OrderPeak, key: (typeof inputs)[number], by: number): OrderPeak => ({
    ...p,
    [key]: key === 'eta' ? Math.min(1, Math.max(0, p.eta + by)) : p[key] + by,
  });
  // Weights of the two lines: 1/σ² of each breadth, from the same inputs.
  const spread = peaks.map((p) => {
    let l = 0;
    let g = 0;
    for (const key of inputs) {
      const sigma = sigmaOf(p, key);
      if (sigma === 0) continue;
      const up = sampleBreadths(nudged(p, key, sigma), wavelength);
      const down = sampleBreadths(nudged(p, key, -sigma), wavelength);
      l += ((up.lorentz - down.lorentz) / 2) ** 2;
      g += ((up.gauss2 - down.gauss2) / 2) ** 2;
    }
    return { l, g };
  });
  const known = spread.every((v) => v.l > 0 && v.g > 0);
  const weights = {
    lorentz: spread.map((v) => (known ? 1 / v.l : 1)),
    gauss: spread.map((v) => (known ? 1 / v.g : 1)),
  };

  const best = solveOrders(peaks, wavelength, weights);
  if (!(best.sizeLorentz > 0) && !(best.sizeGauss > 0))
    return {
      ok: false,
      reason:
        'The broadening grows with the order as strain does and leaves nothing for size: the crystallites are too large to measure with these peaks.',
    };

  const parts = best.orders;
  const dof = 2 * (peaks.length - 2);
  const chi2 = parts.reduce(
    (t, p, i) =>
      t +
      (weights.lorentz[i] as number) *
        (p.lorentz - best.sizeLorentz - best.strainLorentz * p.s2) ** 2 +
      (weights.gauss[i] as number) *
        (p.gauss2 - best.sizeGauss ** 2 - best.strainGauss * p.s2) ** 2,
    0,
  );
  const scale = known && dof > 0 ? Math.sqrt(Math.max(1, chi2 / dof)) : 1;
  const variance = { area: 0, volume: 0, strain2: 0 };
  peaks.forEach((p, i) => {
    for (const key of inputs) {
      const sigma = sigmaOf(p, key);
      if (sigma === 0) continue;
      const at = (by: number) =>
        solveOrders(
          peaks.map((q, j) => (j === i ? nudged(q, key, by) : q)),
          wavelength,
          weights,
        );
      const [up, down] = [at(sigma), at(-sigma)];
      for (const q of ['area', 'volume', 'strain2'] as const)
        variance[q] += ((up[q] - down[q]) / 2) ** 2;
    }
  });
  const sd = (v: number) => (known ? Math.sqrt(v) * scale : NaN);

  const notes: string[] = [];
  if (best.hook)
    notes.push(
      'The size coefficients curve down at small L (the hook effect), usually because the background was taken too high or the peak shape is too Gaussian. The area-weighted size is therefore read from the steepest slope.',
    );
  if (best.clipped.lorentz === 'm' || best.clipped.gauss === 'm')
    notes.push(
      `The ${[best.clipped.lorentz === 'm' && 'Lorentzian', best.clipped.gauss === 'm' && 'Gaussian'].filter(Boolean).join(' and ')} breadth does not grow with the order, so its strain part was set to zero.`,
    );
  if (best.clipped.lorentz === 'a')
    notes.push('No Lorentzian size broadening was found, so the area-weighted size is uncertain.');
  if (peaks.some((p) => p.eta <= 0.001 || p.eta >= 0.999))
    notes.push(
      'A peak was fitted as a pure Gaussian or Lorentzian. The method needs the real shape: fit with a pseudo-Voigt whose η is free.',
    );
  if (sd(variance.area) >= best.area || sd(variance.volume) >= best.volume)
    return {
      ok: false,
      reason:
        'The widths and shapes of these peaks are too uncertain: the uncertainty of the size is larger than the size itself. Use more counts, or more orders.',
    };
  const strain = Math.sqrt(best.strain2);
  return {
    ok: true,
    result: {
      areaSize: { value: best.area * NM, sigma: sd(variance.area) * NM },
      volumeSize: { value: best.volume * NM, sigma: sd(variance.volume) * NM },
      strain: strain > 0 ? { value: strain, sigma: sd(variance.strain2) / (2 * strain) } : null,
      sizeLorentz: best.sizeLorentz,
      sizeGauss: best.sizeGauss,
      strainLorentz: best.strainLorentz,
      strainGauss: best.strainGauss,
      hook: best.hook,
      orders: best.orders,
      notes,
    },
  };
}

/** The size coefficient A_S(L), L in nm. */
export const sizeCoefficient = (r: WarrenAverbach, lengthNm: number): number => {
  const l = lengthNm / NM;
  return Math.exp(-2 * r.sizeLorentz * l - Math.PI * (r.sizeGauss * l) ** 2);
};

/** Whether two reflections are orders of one another, for example (111) and (222). */
export function sameDirection(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): boolean {
  const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return cross.every((v) => v === 0);
}
