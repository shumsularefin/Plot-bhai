import { ELEMENT_BY_SYMBOL } from '../../elements';
import { AVOGADRO } from '../analysis/density';
import type { Dispersion } from '../rietveld/structure';

/*
 * Optical constants of a material for X-rays, n = 1 − δ + iβ, from its composition and density:
 *   δ = r_e λ²/(2π) · N Σ c_i (Z_i + f′_i),   β = r_e λ²/(2π) · N Σ c_i f″_i
 * with r_e the classical electron radius, c_i the atoms of element i in the formula, N the formula
 * units per volume (N_A ρ/M), Z_i the atomic number (the scattering factor in the forward
 * direction) and f′, f″ the anomalous-dispersion terms (data/reference/anomalous-dispersion.json,
 * for the Kα1 line of six anodes). Total reflection ends at θ_c = √(2δ).
 * (J. Als-Nielsen and D. McMorrow, Elements of Modern X-ray Physics, Wiley, chapter 3.)
 */

/** Classical electron radius, Å (CODATA 2018: 2.8179403262e−15 m). */
export const ELECTRON_RADIUS_A = 2.8179403262e-5;

export interface OpticalConstants {
  delta: number;
  beta: number;
}

/** δ and β at 1 g/cm³ (both are proportional to the density); null for an unknown element. */
export function opticsPerDensity(
  counts: Readonly<Record<string, number>>,
  wavelengthA: number,
  dispersion: Dispersion | undefined,
  weights: Readonly<Record<string, number>>,
): OpticalConstants | null {
  let mass = 0;
  let f1 = 0;
  let f2 = 0;
  for (const [symbol, n] of Object.entries(counts)) {
    const element = ELEMENT_BY_SYMBOL.get(symbol);
    const weight = weights[symbol];
    if (!element || weight === undefined) return null;
    const [fp, fpp] = dispersion?.[symbol] ?? [0, 0];
    mass += n * weight;
    f1 += n * (element.z + fp);
    f2 += n * fpp;
  }
  if (!(mass > 0)) return null;
  const perA3 = (AVOGADRO * 1e-24) / mass;
  const k = (ELECTRON_RADIUS_A * wavelengthA * wavelengthA * perA3) / (2 * Math.PI);
  return { delta: k * f1, beta: k * f2 };
}
