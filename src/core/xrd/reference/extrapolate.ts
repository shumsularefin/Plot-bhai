/*
 * Precise lattice parameters: the cell refined together with the systematic error of the peak
 * positions, which is what an extrapolation to θ = 90° does.
 *
 * Bragg's law differentiated gives Δd/d = −cot θ · Δθ, so every geometrical error of a
 * diffractometer vanishes at θ = 90°. For each error the apparent spacing follows
 *   d_obs = d (1 + K f(θ)),
 * with f the extrapolation function and K the drift constant:
 *
 *   nelson-riley   f = ½ (cos²θ/sin θ + cos²θ/θ)   absorption and mixed errors
 *                  (J. B. Nelson and D. P. Riley, Proc. Phys. Soc. 57 (1945) 160–177)
 *   bradley-jay    f = cos²θ                       (A. J. Bradley and A. H. Jay, Proc. Phys.
 *                  Soc. 44 (1932) 563–579); meant for high angles, θ above about 60°
 *   displacement   f = cos²θ/sin θ                 specimen displaced by s in a flat-plate
 *                  (Bragg–Brentano) goniometer of radius R: Δ2θ = −2 s cos θ / R, so K = s/R
 *   zero           f = cot θ                       constant offset z of the 2θ scale,
 *                  Δ2θ = z, so K = −z/2 (radians)
 *
 * For a cubic crystal this is the straight line a_obs = a₀ + a₀ K f(θ), read at f = 0. For the
 * others it is Cohen's method (M. U. Cohen, Rev. Sci. Instrum. 6 (1935) 68–74): the reciprocal
 * cell and K are found together by linear least squares (refineLattice). Both cases are solved the
 * same way here, with the peak position uncertainties as weights.
 */

import {
  refineLattice,
  ZERO_SHIFT,
  type Estimate,
  type LatticeFit,
  type LatticePeak,
  type LatticeSystem,
  type ShiftTerm,
} from './lattice.ts';

const DEG = Math.PI / 180;

export type ExtrapolationKind = 'nelson-riley' | 'bradley-jay' | 'displacement' | 'zero';

/** f(θ) of each extrapolation, θ in radians. */
export const EXTRAPOLATION: Record<ExtrapolationKind, (theta: number) => number> = {
  'nelson-riley': (t) => (Math.cos(t) ** 2 / Math.sin(t) + Math.cos(t) ** 2 / t) / 2,
  'bradley-jay': (t) => Math.cos(t) ** 2,
  displacement: (t) => Math.cos(t) ** 2 / Math.sin(t),
  zero: (t) => 1 / Math.tan(t),
};

/** Below this 2θ the cos²θ function no longer straightens the errors (θ = 60°). */
export const BRADLEY_JAY_FROM = 120;

/** Without a peak above this 2θ the extrapolation reaches far beyond the data. */
export const HIGH_ANGLE_FROM = 100;

/** Peak displacement (degrees 2θ) for K = 1: Δ2θ = −2 tan θ · f(θ). */
const shiftTerm = (kind: ExtrapolationKind): ShiftTerm =>
  kind === 'zero'
    ? ZERO_SHIFT
    : {
        name: 'the drift constant',
        shape: (twoTheta) => {
          const theta = (twoTheta * DEG) / 2;
          return (-2 * Math.tan(theta) * EXTRAPOLATION[kind](theta)) / DEG;
        },
      };

export interface ExtrapolationPoint {
  hkl: readonly [number, number, number];
  twoTheta: number;
  /** f(θ) of the observed peak. */
  f: number;
  /** Apparent first cell edge from this peak alone, keeping the refined axial ratios, Å. */
  a: number;
  /** Its uncertainty from that of the peak position; NaN when that is unknown. */
  sigma: number;
}

export interface Extrapolation {
  kind: ExtrapolationKind;
  fit: LatticeFit;
  points: ExtrapolationPoint[];
  /** a₀ (Å) and the slope a₀K of the line through the points. */
  intercept: number;
  slope: number;
  /** Drift constant K, dimensionless (s/R for the displacement). */
  drift: Estimate;
  /** The same cell without any correction, to show what the correction changed. */
  uncorrected: LatticeFit;
  notes: string[];
}

export type ExtrapolationOutcome =
  { ok: true; result: Extrapolation } | { ok: false; reason: string };

/**
 * Refines the cell with one systematic error of the given kind. Refuses with fewer peaks than
 * parameters plus one: without a spare peak neither the line nor its uncertainty can be checked.
 * wavelength λ in Å, peak positions in degrees 2θ.
 */
export function extrapolateLattice(
  system: LatticeSystem,
  peaks: readonly LatticePeak[],
  wavelength: number,
  kind: ExtrapolationKind,
): ExtrapolationOutcome {
  const used =
    kind === 'bradley-jay' ? peaks.filter((p) => p.twoTheta >= BRADLEY_JAY_FROM) : [...peaks];
  const plain = refineLattice(system, used, wavelength, false);
  const refined = refineLattice(system, used, wavelength, [shiftTerm(kind)]);
  const where = kind === 'bradley-jay' ? ` above 2θ = ${BRADLEY_JAY_FROM}°` : '';
  if (refined.ok && refined.fit.dof < 1)
    return {
      ok: false,
      reason: `At least ${refined.fit.n + 1} uniquely indexed peaks${where} are needed, so that the line can be checked; there are ${refined.fit.n}.`,
    };
  if (!refined.ok)
    return {
      ok: false,
      reason: where ? `Peaks${where} are used for cos²θ. ${refined.reason}` : refined.reason,
    };
  if (!plain.ok) return plain;

  const { fit } = refined;
  const a0 = (fit.edges[0] as LatticeFit['edges'][number]).a.value;
  const raw = fit.shifts[0] as Estimate;
  const drift =
    kind === 'zero' ? { value: (-raw.value * DEG) / 2, sigma: (raw.sigma * DEG) / 2 } : raw;
  const slope = a0 * drift.value;
  const points = used.map((p, i) => {
    const theta = (p.twoTheta * DEG) / 2;
    // The calculated position without the shift gives d of the refined cell for this (hkl).
    const shifted = p.twoTheta - (fit.residuals[i] as number);
    const trueTheta = ((shifted - raw.value * shiftTerm(kind).shape(p.twoTheta, p.hkl)) * DEG) / 2;
    return {
      hkl: p.hkl,
      twoTheta: p.twoTheta,
      f: EXTRAPOLATION[kind](theta),
      a: (a0 * Math.sin(trueTheta)) / Math.sin(theta),
      sigma: p.sigma !== undefined ? (a0 / Math.tan(theta)) * ((p.sigma * DEG) / 2) : NaN,
    };
  });

  const notes: string[] = [];
  const top = Math.max(...used.map((p) => p.twoTheta));
  if (top < HIGH_ANGLE_FROM)
    notes.push(
      `The highest peak used is at ${top.toFixed(1)}° 2θ. The line is extrapolated far beyond the data, so the result depends on the chosen function. Peaks above ${HIGH_ANGLE_FROM}° make it much more certain.`,
    );
  if (Math.abs(drift.value) < 2 * drift.sigma)
    notes.push(
      'The systematic error is smaller than twice its uncertainty, so these peaks do not show that a correction is needed.',
    );
  if (fit.dof < 3)
    notes.push(
      `Only ${fit.dof} spare ${fit.dof === 1 ? 'peak' : 'peaks'}: the uncertainty itself is uncertain.`,
    );
  return {
    ok: true,
    result: {
      kind,
      fit,
      points,
      intercept: a0,
      slope,
      drift,
      uncorrected: plain.fit,
      notes,
    },
  };
}
