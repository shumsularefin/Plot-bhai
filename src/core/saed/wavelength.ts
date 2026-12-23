/*
 * Wavelength of an electron accelerated through a potential V, with the relativistic correction
 * (D. B. Williams and C. B. Carter, Transmission Electron Microscopy, 2nd ed., Springer 2009,
 * section 1.3):
 *   λ = h / √(2 m₀ e V (1 + e V / (2 m₀ c²)))
 * with the CODATA 2018 constants h, m₀, e and c below. λ in Å, V in volts.
 * 100 kV → 0.03701 Å, 200 kV → 0.02508 Å, 300 kV → 0.01969 Å (Williams and Carter, Table 1.2).
 */

const H = 6.62607015e-34; // J s
const M0 = 9.1093837015e-31; // kg
const E = 1.602176634e-19; // C
const C = 299792458; // m s⁻¹

/** Relativistic electron wavelength (Å) for an accelerating voltage in kilovolts. */
export function electronWavelength(kV: number): number {
  const v = kV * 1000;
  const p = Math.sqrt(2 * M0 * E * v * (1 + (E * v) / (2 * M0 * C * C)));
  return (H / p) * 1e10;
}
