/*
 * Thermal expansion coefficients from lattice parameters measured at several temperatures.
 *
 * Each edge (or the volume) is fitted by weighted least squares with a polynomial of order 1 to 3,
 *   y(T) = Σ_k c_k (T − T_r)^k,       weights 1/σ²,
 * centred on the reference temperature T_r. The true (instantaneous) coefficient is
 *   α(T) = (1/y) dy/dT,       at T_r: α = c₁/c₀,
 * and the mean coefficient between the first and last temperature is
 *   ᾱ = [y(T₂) − y(T₁)] / [y(T₁) (T₂ − T₁)].
 * The same for the volume gives the volume coefficient. The covariance is scaled by χ²_ν, the scatter
 * about the curve, as weightedLinearFit does. Temperatures in °C or K (only differences count);
 * coefficients per degree.
 */

import { invert } from '../../math/linear.ts';
import type { Estimate } from '../reference/lattice.ts';

export interface ExpansionPoint {
  t: number;
  value: number;
  sigma: number;
}

export interface ExpansionFit {
  order: 1 | 2 | 3;
  reference: number;
  /** c_k with their uncertainties. */
  coefficients: Estimate[];
  /** α at the reference temperature, and the mean over the measured range, per degree. */
  alpha: Estimate;
  mean: Estimate;
  range: [number, number];
  reducedChi2: number;
  n: number;
  at: (t: number) => number;
}

export type ExpansionOutcome = { ok: true; fit: ExpansionFit } | { ok: false; reason: string };

/** Weighted polynomial fit and its coefficients; needs one temperature more than coefficients. */
export function thermalExpansion(
  points: readonly ExpansionPoint[],
  order: 1 | 2 | 3,
  reference: number,
): ExpansionOutcome {
  const used = points.filter(
    (p) => Number.isFinite(p.t) && Number.isFinite(p.value) && p.sigma > 0,
  );
  const temperatures = new Set(used.map((p) => p.t));
  const m = order + 1;
  if (temperatures.size < m + 1)
    return {
      ok: false,
      reason: `${order === 1 ? 'A straight line' : `A polynomial of order ${order}`} needs at least ${m + 1} different temperatures with an uncertainty, so that its fit can be checked; there ${temperatures.size === 1 ? 'is' : 'are'} ${temperatures.size}.`,
    };
  const lo = Math.min(...temperatures);
  const hi = Math.max(...temperatures);
  // Scaled temperature and centred y keep the normal equations well conditioned.
  const scale = Math.max(hi - reference, reference - lo, 1e-9);
  const row = (t: number) => Array.from({ length: m }, (_, k) => ((t - reference) / scale) ** k);
  const base = (used[0] as ExpansionPoint).value;
  const w = used.map((p) => 1 / p.sigma ** 2);
  const rows = used.map((p) => row(p.t));
  const normal = Array.from({ length: m }, (_, j) =>
    Array.from({ length: m }, (__, k) =>
      rows.reduce((s, r, i) => s + (w[i] as number) * (r[j] as number) * (r[k] as number), 0),
    ),
  );
  const norm = Math.max(...normal.map((r, j) => r[j] as number));
  const inverse = invert(normal.map((r) => r.map((v) => v / norm)))?.map((r) =>
    r.map((v) => v / norm),
  );
  if (!inverse) return { ok: false, reason: 'The temperatures do not fix the polynomial.' };
  const right = Array.from({ length: m }, (_, j) =>
    rows.reduce(
      (s, r, i) =>
        s + (w[i] as number) * (r[j] as number) * ((used[i] as ExpansionPoint).value - base),
      0,
    ),
  );
  const c = inverse.map((r) => r.reduce((s, v, k) => s + v * (right[k] as number), 0));
  const evaluate = (t: number) => base + row(t).reduce((s, v, k) => s + v * (c[k] as number), 0);
  const chi2 = used.reduce((s, p, i) => s + (w[i] as number) * (p.value - evaluate(p.t)) ** 2, 0);
  const reducedChi2 = chi2 / (used.length - m);
  const sigmaOf = (gradient: readonly number[]) => {
    let v = 0;
    for (let j = 0; j < m; j++)
      for (let k = 0; k < m; k++)
        v +=
          (gradient[j] as number) *
          (gradient[k] as number) *
          ((inverse[j] as number[])[k] as number);
    return Math.sqrt(Math.max(0, v) * reducedChi2);
  };
  const y0 = base + (c[0] as number);
  const slope = (c[1] as number) / scale;
  const alpha = slope / y0;
  const [first, last] = [evaluate(lo), evaluate(hi)];
  const mean = (last - first) / (first * (hi - lo));
  const [rowLo, rowHi] = [row(lo), row(hi)];
  return {
    ok: true,
    fit: {
      order,
      reference,
      coefficients: c.map((v, k) => ({
        value: (k === 0 ? base + v : v) / scale ** k,
        sigma: sigmaOf(c.map((_, j) => (j === k ? 1 : 0))) / scale ** k,
      })),
      alpha: {
        value: alpha,
        sigma: sigmaOf(c.map((_, k) => (k === 0 ? -alpha / y0 : k === 1 ? 1 / (scale * y0) : 0))),
      },
      mean: {
        value: mean,
        sigma: sigmaOf(
          c.map(
            (_, k) =>
              ((rowHi[k] as number) - (rowLo[k] as number) * (last / first)) / (first * (hi - lo)),
          ),
        ),
      },
      range: [lo, hi],
      reducedChi2,
      n: used.length,
      at: evaluate,
    },
  };
}
