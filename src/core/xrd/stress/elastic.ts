/*
 * Diffraction (X-ray) elastic constants S1 and ½S2 of a reflection hkl for a polycrystal of cubic
 * grains without texture, from the single-crystal stiffnesses C11, C12, C44.
 *
 * With K = (C11 + 2 C12)/3 (the bulk modulus, the same for every orientation of a cubic grain),
 * C' = (C11 − C12)/2 and Γ = (h²k² + k²l² + l²h²)/(h² + k² + l²)², a grain with shear compliances
 * 1/(2C') on the cube axes and 1/(2C44) on the diagonals gives, averaged about the hkl normal,
 *   ½S2 = p + 3Γ (q − p),    S1 = 1/(9K) − ½S2/3,    p = 1/(2C'), q = 1/(2C44)
 * for equal stress in every grain (Reuss); it is the usual
 *   ½S2 = S11 − S12 − 3 S0 Γ,  S1 = S12 + S0 Γ,  S0 = S11 − S12 − S44/2.
 * Voigt (equal strain) has no hkl dependence: ½S2 = 1/(2 G_V), G_V = (2C' + 3C44)/5.
 * Hill is the mean of the two (R. Hill, Proc. Phys. Soc. A 65 (1952) 349).
 * Kröner (E. Kröner, Z. Phys. 151 (1958) 504) puts a spherical grain in the average medium. The
 * medium resists the shape change of the grain with the shear stiffness
 *   G* = G (9K + 8G) / [6 (K + 2G)]   (Eshelby's sphere)
 * so each shear compliance 1/(2g) becomes (G + G*) / [2G (g + G*)], put in the Reuss formula. G is
 * the self-consistent shear modulus, for which the orientation mean gives back 1/(2G).
 *
 * C_ij in GPa; S1 and ½S2 in TPa⁻¹ (10⁻⁶ MPa⁻¹).
 */

export type AveragingModel = 'kroner' | 'hill' | 'reuss' | 'voigt';

export const MODEL_NAMES: Record<AveragingModel, string> = {
  kroner: 'Kröner (grain in an average medium)',
  hill: 'Hill (mean of Reuss and Voigt)',
  reuss: 'Reuss (same stress in all grains)',
  voigt: 'Voigt (same strain in all grains)',
};

export interface CubicStiffness {
  c11: number;
  c12: number;
  c44: number;
}

export interface ElasticConstants {
  /** S1 = −ν/E of the reflection, TPa⁻¹. */
  s1: number;
  /** ½S2 = (1 + ν)/E of the reflection, TPa⁻¹. */
  halfS2: number;
}

/**
 * Single-crystal stiffnesses of cubic elements at room temperature, GPa: H. Ledbetter and S. Kim,
 * "Monocrystal elastic constants and derived properties of the cubic and the hexagonal elements",
 * in Handbook of Elastic Properties of Solids, Liquids, and Gases, vol. II (Academic Press, 2001),
 * chapter 7, Table 7.1 (read from the copy served by NIST, publication 851172).
 */
export const CUBIC_MATERIALS: readonly ({ id: string; name: string } & CubicStiffness)[] = [
  { id: 'fe-alpha', name: 'α-Fe (ferrite)', c11: 231.4, c12: 134.7, c44: 116.4 },
  { id: 'fe-gamma', name: 'γ-Fe', c11: 276.0, c12: 173.5, c44: 136.3 },
  { id: 'al', name: 'Al', c11: 106.75, c12: 60.41, c44: 28.34 },
  { id: 'cu', name: 'Cu', c11: 169.68, c12: 122.55, c44: 74.493 },
  { id: 'ni', name: 'Ni', c11: 248.1, c12: 154.9, c44: 124.2 },
  { id: 'cr', name: 'Cr', c11: 350.0, c12: 67.8, c44: 100.8 },
  { id: 'mo', name: 'Mo', c11: 463.7, c12: 157.8, c44: 109.2 },
  { id: 'w', name: 'W', c11: 522.39, c12: 204.37, c44: 160.83 },
  { id: 'nb', name: 'Nb', c11: 240.19, c12: 125.58, c44: 28.22 },
  { id: 'ta', name: 'Ta', c11: 260.23, c12: 154.46, c44: 82.55 },
  { id: 'v', name: 'V', c11: 228.7, c12: 119.0, c44: 43.15 },
  { id: 'ag', name: 'Ag', c11: 122.2, c12: 90.7, c44: 45.4 },
  { id: 'au', name: 'Au', c11: 192.9, c12: 163.8, c44: 41.5 },
  { id: 'pt', name: 'Pt', c11: 346.7, c12: 250.7, c44: 76.5 },
  { id: 'pd', name: 'Pd', c11: 227.1, c12: 176.04, c44: 71.73 },
  { id: 'si', name: 'Si', c11: 165.78, c12: 63.94, c44: 79.62 },
  { id: 'ge', name: 'Ge', c11: 128.53, c12: 48.26, c44: 66.8 },
];

export const MATERIALS_SOURCE =
  'H. Ledbetter and S. Kim, in Handbook of Elastic Properties of Solids, Liquids, and Gases, vol. II (Academic Press, 2001), Table 7.1';

/** Orientation parameter Γ of a cubic reflection: 0 for h00, 1/3 for hhh. */
export function orientationFactor(h: number, k: number, l: number): number {
  const [a, b, c] = [h * h, k * k, l * l];
  const s = a + b + c;
  return s === 0 ? NaN : (a * b + b * c + c * a) / (s * s);
}

/** Why these stiffnesses cannot belong to a stable cubic crystal, or null. */
export function stiffnessProblem({ c11, c12, c44 }: CubicStiffness): string | null {
  return c44 > 0 && c11 > Math.abs(c12) && c11 + 2 * c12 > 0
    ? null
    : 'These stiffnesses are not possible for a cubic crystal: C44 must be above 0, C11 above |C12| and C11 + 2 C12 above 0.';
}

/** Self-consistent (Kröner) shear modulus of the polycrystal, by fixed-point iteration, same unit. */
export function kronerShear({ c11, c12, c44 }: CubicStiffness): number {
  const bulk = (c11 + 2 * c12) / 3;
  const cPrime = (c11 - c12) / 2;
  let g = (2 * cPrime + 3 * c44) / 5;
  for (let i = 0; i < 200; i++) {
    const star = constraintShear(bulk, g);
    // Orientation mean of the grain strain equals the mean strain: Σ w (G + G*)/(g_i + G*) = 1.
    const next = 1 / (0.4 / (cPrime + star) + 0.6 / (c44 + star)) - star;
    if (Math.abs(next - g) < 1e-12 * g) return next;
    g = next;
  }
  return g;
}

/** Shear stiffness with which an isotropic medium holds a spherical grain (Eshelby). */
const constraintShear = (bulk: number, g: number) =>
  (g * (9 * bulk + 8 * g)) / (6 * (bulk + 2 * g));

/** S1 and ½S2 (TPa⁻¹) of reflection hkl; null for impossible input. */
export function elasticConstants(
  c: CubicStiffness,
  hkl: readonly [number, number, number],
  model: AveragingModel,
): ElasticConstants | null {
  const gamma = orientationFactor(...hkl);
  if (stiffnessProblem(c) || !Number.isFinite(gamma)) return null;
  const bulk = (c.c11 + 2 * c.c12) / 3;
  const cPrime = (c.c11 - c.c12) / 2;
  const directional = (axis: number, diagonal: number) => axis + 3 * gamma * (diagonal - axis);
  const reuss = directional(1 / (2 * cPrime), 1 / (2 * c.c44));
  const voigt = 5 / (2 * (2 * cPrime + 3 * c.c44));
  let halfS2: number;
  if (model === 'reuss') halfS2 = reuss;
  else if (model === 'voigt') halfS2 = voigt;
  else if (model === 'hill') halfS2 = (reuss + voigt) / 2;
  else {
    const g = kronerShear(c);
    const star = constraintShear(bulk, g);
    const compliance = (shear: number) => (g + star) / (2 * g * (shear + star));
    halfS2 = directional(compliance(cPrime), compliance(c.c44));
  }
  return { s1: 1000 * (1 / (9 * bulk) - halfS2 / 3), halfS2: 1000 * halfS2 };
}
