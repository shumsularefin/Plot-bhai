/*
 * Lorentz, polarisation and absorption (LPA) correction of a broad stress peak. The factor varies
 * over a wide high-angle peak and pulls its top sideways, by different amounts at different tilts
 * in the ω method, so the intensity is divided by it before fitting:
 *   LP = (1 + cos² 2θ) / sin² θ          (unpolarised tube radiation, no monochromator)
 *   A  = 1 − tan ψ · cot θ               (ω method: tilt in the diffraction plane, ψ = ω − θ)
 *   A  = constant over the peak          (χ method: tilt out of the diffraction plane)
 * A follows from the path lengths of the incident beam (at θ + ψ to the surface) and the
 * diffracted beam (at θ − ψ) in a thick sample. (I. C. Noyan and J. B. Cohen, Residual Stress,
 * Springer 1987.)
 */

export type TiltMode = 'chi' | 'omega';

const RAD = Math.PI / 180;

/** The LPA factor at 2θ (degrees) for tilt ψ (degrees); not above 0 when a beam lies below the surface. */
export function lpaFactor(twoTheta: number, psiDeg: number, mode: TiltMode): number {
  const theta = (twoTheta / 2) * RAD;
  const lp = (1 + Math.cos(2 * theta) ** 2) / Math.sin(theta) ** 2;
  return mode === 'chi' ? lp : lp * (1 - Math.tan(psiDeg * RAD) / Math.tan(theta));
}

/**
 * Intensity divided by the LPA factor, scaled so the middle of the range keeps its size. Null when
 * the factor is not positive somewhere (the tilt is impossible in the ω method at this angle).
 */
export function correctLpa(
  twoTheta: Float64Array,
  intensity: Float64Array,
  psiDeg: number,
  mode: TiltMode,
): Float64Array | null {
  const middle = lpaFactor(twoTheta[twoTheta.length >> 1] ?? 0, psiDeg, mode);
  const out = intensity.slice();
  for (let i = 0; i < out.length; i++) {
    const f = lpaFactor(twoTheta[i] as number, psiDeg, mode);
    if (!(f > 0) || !(middle > 0)) return null;
    out[i] = ((intensity[i] as number) * middle) / f;
  }
  return out;
}
