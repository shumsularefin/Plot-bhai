/*
 * Rocking curves. The width of the instrument is taken out of the measured FWHM as for the sum of
 * two Gaussians, β² = B² − b². For a film made of slightly misoriented blocks the threading
 * dislocation density is estimated from
 *   ρ = β² / (4.35 b²)       (4.35 ≈ 2π ln 2; β in radians, b the Burgers vector)
 * (P. Gay, P. B. Hirsch and A. Kelly, Acta Metall. 1 (1953) 315), with the tilt width of a
 * symmetric reflection for screw dislocations and the twist width of a steeply inclined (skew)
 * reflection for edge dislocations. V. M. Kaganer, O. Brandt, A. Trampert and K. H. Ploog, Phys.
 * Rev. B 72 (2005) 045423, show that this formula does not strictly hold for randomly placed
 * dislocations: in their two GaN films it gave densities several times too low.
 */

export interface RockingWidth {
  /** Corrected FWHM, degrees, and standard uncertainty. */
  fwhm: number;
  sigma: number;
}

/** FWHM without the instrument's part, or null when the peak is no wider than the instrument. */
export function correctedWidth(
  measured: number,
  measuredSigma: number,
  instrument: number,
): RockingWidth | null {
  if (!(measured > instrument)) return null;
  const fwhm = Math.sqrt(measured * measured - instrument * instrument);
  return { fwhm, sigma: (measured / fwhm) * measuredSigma };
}

/** Dislocation density, cm⁻², from the corrected FWHM (degrees) and the Burgers vector (Å). */
export function dislocationDensity(
  width: RockingWidth,
  burgersA: number,
): { density: number; sigma: number } {
  const beta = (width.fwhm * Math.PI) / 180;
  const b = burgersA * 1e-8;
  const density = (beta * beta) / (4.35 * b * b);
  return { density, sigma: (2 * density * width.sigma) / width.fwhm };
}
