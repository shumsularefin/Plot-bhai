import { linearModelFit } from '../../math/linearModel';
import type { DataMessage } from '../types';
import type { ElasticConstants } from './elastic';

/*
 * Residual stress by the sin²ψ method. For a polycrystal without texture and a stress state with
 * no component normal to the surface (σ33 = 0, the biaxial assumption; X-rays reach only a few
 * micrometres), the lattice spacing measured along the direction (φ, ψ) is
 *   (d_ψ − d0)/d0 = ½S2 σ_φ sin²ψ + ½S2 τ_φ sin 2ψ + S1 (σ11 + σ22)
 * where σ_φ is the normal stress along the measured surface direction φ and τ_φ the shear stress
 * σ_φ3 on the surface plane, seen as ψ splitting (different d at +ψ and −ψ).
 * (I. C. Noyan and J. B. Cohen, Residual Stress, Springer 1987; European standard EN 15305:2008.)
 *
 * d = a + b sin²ψ + c sin 2ψ is fitted by weighted linear least squares and
 *   σ_φ = b / (d0 ½S2),   τ_φ = c / (d0 ½S2).
 * When d0 is not given the intercept a (d at ψ = 0) takes its place; the error of the stress is of
 * the order of the elastic strain, about 0.1 %. The c term is fitted only with tilts on both sides.
 *
 * Uncertainties are those of the fit, multiplied by √χ²ν when the points scatter more than their
 * own σ explains. They do not include the uncertainty of the elastic constants.
 */

export interface TiltPoint {
  /** Tilt, degrees, with sign. */
  psiDeg: number;
  /** Lattice spacing, Å, and its standard uncertainty (null when not known). */
  d: number;
  dSigma: number | null;
}

export interface StressResult {
  /** Normal stress along the measured direction, MPa. */
  normal: number;
  normalSigma: number;
  /** Shear stress, MPa; null when the tilts are on one side only. */
  shear: number | null;
  shearSigma: number | null;
  /** Coefficients of d = a + b sin²ψ + c sin 2ψ, Å. */
  a: number;
  aSigma: number;
  b: number;
  bSigma: number;
  c: number;
  cSigma: number;
  /** Spacing the strain was divided by, Å, and whether it was typed. */
  d0: number;
  d0Typed: boolean;
  /** Strain-free spacing if the in-plane stress is the same in every direction, Å. */
  d0Biaxial: number;
  /** χ²ν with the σ of the points; null when they have none. */
  reducedChi2: number | null;
  rSquared: number;
  /** d − fit for each point, Å. */
  residuals: number[];
  messages: DataMessage[];
}

export type StressOutcome = { ok: true; result: StressResult } | { ok: false; error: string };

const RAD = Math.PI / 180;
const sin2 = (psi: number) => Math.sin(psi * RAD) ** 2;
/** Tilts closer to the normal than this (degrees) belong to neither side. */
const SIDE = 1;

/** True when the tilts can show ψ splitting: at least two on each side of the normal. */
export function hasBothSides(psi: readonly number[]): boolean {
  return psi.filter((p) => p > SIDE).length >= 2 && psi.filter((p) => p < -SIDE).length >= 2;
}

/** The sin²ψ analysis of one reflection. Limits in the messages are my own choices. */
export function stressFromTilts(
  points: readonly TiltPoint[],
  constants: ElasticConstants,
  d0Typed: number | null,
): StressOutcome {
  const usable = points.filter((p) => Number.isFinite(p.psiDeg) && p.d > 0);
  if (!(constants.halfS2 > 0)) return { ok: false, error: '½S2 must be above 0.' };
  if (usable.some((p) => Math.abs(p.psiDeg) >= 90))
    return { ok: false, error: 'Every tilt ψ must be between −90° and 90°.' };
  const levels = new Set(usable.map((p) => Math.round(sin2(p.psiDeg) * 200)));
  if (levels.size < 3)
    return {
      ok: false,
      error: `At least 3 clearly different tilts are needed, and ${levels.size} ${levels.size === 1 ? 'was' : 'were'} found. Five or more are usual.`,
    };
  const xs = usable.map((p) => sin2(p.psiDeg));
  const range = Math.max(...xs) - Math.min(...xs);
  if (range < 0.1)
    return {
      ok: false,
      error: `The tilts cover only ${range.toFixed(2)} in sin²ψ, too little for a slope. Measure up to about ψ = 45° (sin²ψ = 0.5) or more.`,
    };

  const messages: DataMessage[] = [];
  const known = usable.every((p) => p.dSigma !== null && p.dSigma > 0);
  const sigma = usable.map((p) => (known ? (p.dSigma as number) : 1e-4));
  const y = usable.map((p) => p.d);
  const both = hasBothSides(usable.map((p) => p.psiDeg)) && usable.length >= 4;
  const row = (p: TiltPoint) =>
    both ? [1, sin2(p.psiDeg), Math.sin(2 * p.psiDeg * RAD)] : [1, sin2(p.psiDeg)];
  const fit = linearModelFit(usable.map(row), y, sigma);
  if (!fit) return { ok: false, error: 'The line could not be fitted to these points.' };

  const chi2 = fit.reducedChi2;
  // Known σ: never report less than the points' own σ gives. Unknown σ: the scatter is all there is.
  const scale = known ? Math.sqrt(Math.max(1, chi2 || 1)) : Math.sqrt(chi2);
  const se = (j: number) => Math.sqrt((fit.covariance[j] as number[])[j] as number) * scale;
  const [a, b] = fit.parameters as [number, number];
  const c = both ? (fit.parameters[2] as number) : 0;
  const d0 = d0Typed ?? a;
  const toStress = 1e6 / (d0 * constants.halfS2); // strain / TPa⁻¹ → MPa
  const normalSigma = se(1) * toStress;
  const mean = y.reduce((s, v) => s + v, 0) / y.length;
  const sst = y.reduce((s, v) => s + (v - mean) ** 2, 0);
  const ssr = fit.residuals.reduce((s, v) => s + v * v, 0);

  if (range < 0.3)
    messages.push({
      level: 'warning',
      text: `The tilts cover only ${range.toFixed(2)} in sin²ψ. A range of 0.5 or more makes the slope more reliable.`,
    });
  if (usable.length < 5)
    messages.push({
      level: 'warning',
      text: `Only ${usable.length} points. With so few, curvature or oscillation cannot be seen.`,
    });
  if (d0Typed !== null && Math.abs(d0Typed / a - 1) > 0.01)
    messages.push({
      level: 'warning',
      text: `The typed d0 differs from the measured spacing by ${(100 * Math.abs(d0Typed / a - 1)).toFixed(1)} %. Check that it belongs to this reflection.`,
    });

  // Curvature: is an extra sin⁴ψ term needed?
  if (usable.length >= (both ? 6 : 5)) {
    const curved = linearModelFit(
      usable.map((p) => [...row(p), sin2(p.psiDeg) ** 2]),
      y,
      sigma,
    );
    const last = both ? 3 : 2;
    if (curved) {
      const s = Math.sqrt(
        ((curved.covariance[last] as number[])[last] as number) *
          (known ? Math.max(1, curved.reducedChi2 || 1) : curved.reducedChi2),
      );
      const t = Math.abs(curved.parameters[last] as number) / s;
      const bend = Math.abs(curved.parameters[last] as number) * range * range;
      if (t > 4 && bend > 0.1 * Math.abs(b) * range)
        messages.push({
          level: 'warning',
          text: 'The points curve away from a straight line. This points to a stress that changes with depth, a stress normal to the surface or texture, and the simple sin²ψ stress is then only a rough average.',
        });
    }
  }
  const scatter = Math.sqrt(ssr / Math.max(1, usable.length - fit.parameters.length));
  if (known && chi2 > 9)
    messages.push({
      level: 'warning',
      text: `The points scatter ${Math.sqrt(chi2).toFixed(1)} times more than their own uncertainties explain. Oscillation about the line is typical of texture or of large grains. The uncertainty given is enlarged to match the scatter.`,
    });
  else if (!known && scatter > 0.1 * Math.abs(b) * range)
    messages.push({
      level: 'warning',
      text: 'The points scatter by more than a tenth of the change along the line. If they oscillate, texture or large grains are the usual reason.',
    });
  if (both && Math.abs(c) > 3 * se(2))
    messages.push({
      level: 'info',
      text: 'The spacing differs between positive and negative tilts (ψ splitting), which means a shear stress, or a sample that is not at the centre of the goniometer.',
    });
  if (!both)
    messages.push({
      level: 'info',
      text: 'The tilts are on one side only, so shear stress cannot be found and is assumed to be zero.',
    });
  if (Math.abs(b * toStress) < 2 * normalSigma)
    messages.push({
      level: 'info',
      text: 'The stress is smaller than twice its uncertainty, so it cannot be told apart from zero.',
    });

  const freeTilt = (-2 * constants.s1) / constants.halfS2;
  return {
    ok: true,
    result: {
      normal: b * toStress,
      normalSigma,
      shear: both ? c * toStress : null,
      shearSigma: both ? se(2) * toStress : null,
      a,
      aSigma: se(0),
      b,
      bSigma: se(1),
      c,
      cSigma: both ? se(2) : 0,
      d0,
      d0Typed: d0Typed !== null,
      d0Biaxial: a + b * freeTilt,
      reducedChi2: known ? chi2 : null,
      rSquared: sst > 0 ? 1 - ssr / sst : NaN,
      residuals: fit.residuals,
      messages,
    },
  };
}
