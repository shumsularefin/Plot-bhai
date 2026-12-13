/*
 * Electrons as the radiation: wavelength, atomic scattering factors and the kinematic intensity
 * of the rings of a polycrystalline (or nanocrystalline) sample.
 *
 * Wavelength of an electron accelerated through a potential V, with the relativistic correction
 * (D. B. Williams and C. B. Carter, Transmission Electron Microscopy, 2nd ed., Springer 2009,
 * section 1.3):
 *   λ = h / √(2 m₀ e V (1 + e V / (2 m₀ c²)))
 * with the CODATA 2018 constants h, m₀, e and c below. λ in Å, V in volts.
 * 100 kV → 0.03701 Å, 200 kV → 0.02508 Å, 300 kV → 0.01969 Å (Williams and Carter, Table 1.2).
 *
 * Atomic scattering factor for electrons from the X-ray factor by the Mott–Bethe formula
 * (J. M. Cowley, in International Tables for Crystallography Vol. C, 3rd ed. 2004, section 4.3.1):
 *   f_e(s) = (Z − f_x(s)) / (8 π² a₀ s²)      (Å, non-relativistic; s = sin θ / λ in Å⁻¹)
 * with a₀ the Bohr radius in Å. The relativistic factor m/m₀ multiplies every f_e alike, so it
 * drops out of relative intensities and is left out. f_x is the four-Gaussian fit of
 * International Tables Vol. C (data/reference/scattering-factors.json), valid for s < 2 Å⁻¹,
 * which covers every ring with d > 0.25 Å.
 *
 * Ring intensity. In the kinematic approximation the power diffracted into the whole ring of a
 * line from randomly oriented crystallites is (B. E. Warren, X-ray Diffraction, Addison-Wesley
 * 1969, chapter 4, without the X-ray polarisation factor)
 *   P ∝ m |F|² λ³ / sin θ,
 * and with the small Bragg angles of electrons, sin θ = λ / (2d), so P ∝ m |F|² d at a fixed
 * wavelength. A radial profile is an average around the ring, whose circumference is 2πR with
 * R ∝ 1/d, so the height of the line in the azimuthally averaged profile is
 *   I ∝ m |F|² d².
 * Real SAED intensities depart from this through dynamical scattering (multiple scattering in
 * thicker crystals) and texture, so the intensities are a guide; ring positions are what the
 * phase match relies on.
 */

import { ELEMENT_BY_SYMBOL } from '../elements';
import { xrayScattering, type FormFactor, type FormFactors } from '../xrd/reference/powder';

const H = 6.62607015e-34; // J s
const M0 = 9.1093837015e-31; // kg
const E = 1.602176634e-19; // C
const C = 299792458; // m s⁻¹
/** Bohr radius, Å (CODATA 2018). */
export const BOHR_RADIUS_A = 0.529177210903;

/** Relativistic electron wavelength (Å) for an accelerating voltage in kilovolts. */
export function electronWavelength(kV: number): number {
  const v = kV * 1000;
  const p = Math.sqrt(2 * M0 * E * v * (1 + (E * v) / (2 * M0 * C * C)));
  return (H / p) * 1e10;
}

/**
 * Electron scattering factor (Å) of a neutral atom at s² = (sin θ / λ)² (Å⁻²), from its X-ray
 * factor by the Mott–Bethe formula. Undefined at s = 0, where every ring of interest is far away.
 * 0 for an element without X-ray factors or atomic number.
 */
export function electronScattering(element: string, s2: number, factors: FormFactors): number {
  const f = factors[element] as FormFactor | undefined;
  const z = ELEMENT_BY_SYMBOL.get(element)?.z;
  if (!f || z === undefined) return 0;
  return (z - xrayScattering(f, s2)) / (8 * Math.PI ** 2 * BOHR_RADIUS_A * s2);
}

/** A line as the ring analysis sees it: d-spacing, multiplicity, Σ|F_e|² and relative intensity. */
export interface ElectronLine {
  /** d-spacing, Å. */
  d: number;
  multiplicity: number;
  /** Σ|F_e|² over the reflections of the line (Å²); null when the structure is unknown. */
  mf2: number | null;
  /** Kinematic ring-averaged intensity m|F|²d², strongest line of the phase = 100; null when unknown. */
  intensity: number | null;
  hkl: [number, number, number][];
}

/** Relative ring-averaged intensities m|F|²d², strongest = 100, of lines with known Σ|F|². */
export function ringIntensities<T extends { d: number; mf2: number | null }>(
  lines: readonly T[],
): (T & { intensity: number | null })[] {
  const raw = lines.map((l) => (l.mf2 === null ? null : l.mf2 * l.d * l.d));
  const top = raw.reduce<number>((m, v) => (v !== null && v > m ? v : m), 0);
  return lines.map((l, i) => {
    const v = raw[i] as number | null;
    return { ...l, intensity: v === null || top <= 0 ? null : (100 * v) / top };
  });
}
