/*
 * Volume fractions of phases by direct comparison of integrated intensities, the method of ASTM
 * E975 for retained austenite: B. L. Averbach and M. Cohen, Trans. AIME 176 (1948) 401–415; B. D.
 * Cullity, Elements of X-ray Diffraction, chapter on quantitative analysis.
 *
 * For a flat sample of randomly oriented grains, line hkl of phase i has I = K R V_i / 2μ, with
 *   R = Σ|F|² · LP(θ) · e^(−2M) / v²
 * (Σ|F|² over the reflections of the line, v the cell volume, Å³; K and μ are the same for all lines of
 * the pattern). So the mean of I/R over the lines of a phase is proportional to its volume
 * fraction, and with a volume fraction C of undetected phases (carbides)
 *   V_i = (1 − C) · ⟨I/R⟩_i / Σ_j ⟨I/R⟩_j.
 * No calibration sample is needed, but the structure of every phase must be known.
 *
 * |F|² includes the anomalous dispersion f′, f″ of every element for the anode, averaged over hkl
 * and its opposite: |Σ(f₀ + f′)…|² + |Σ f″…|².
 */

import {
  lorentzPolarisation,
  reflections,
  xrayScattering,
  type Crystal,
  type FormFactor,
  type FormFactors,
} from '../reference/powder.ts';
import { parseSymop } from '../reference/symmetry.ts';
import type { ReferencePhase } from '../reference/types.ts';
import type { Dispersion } from '../rietveld/structure.ts';

/**
 * Isotropic displacement B (Å²) for atoms whose file gives none: the value behind the temperature
 * factors of ASTM E975 table 1 for iron, −ln(T) λ²/(2 sin²θ) = 0.355 Å².
 */
export const DEFAULT_B = 0.355;

export interface RFactor {
  hkl: [number, number, number][];
  d: number;
  twoTheta: number;
  /** Theoretical integrated intensity per volume fraction (electrons² Å⁻⁶). */
  r: number;
}

/**
 * R of every line of a phase for wavelength λ (Å), or null when the phase has no stored
 * structure or an element without scattering factors. `polarisation` multiplies the classical
 * LP and allows for a monochromator (1 for none).
 */
export function rFactors(
  phase: Pick<ReferencePhase, 'cell' | 'structure'>,
  wavelength: number,
  factors: FormFactors,
  dispersion: Dispersion,
  polarisation: (theta: number) => number = () => 1,
): { lines: RFactor[]; assumedB: boolean } | null {
  const { structure, cell } = phase;
  if (!structure) return null;
  if (structure.atoms.some((a) => !factors[a.element] || !dispersion[a.element])) return null;
  let assumedB = false;
  const crystal: Crystal = {
    cell,
    ops: structure.ops.map(parseSymop),
    atoms: structure.atoms.map((a) => {
      if (a.uIso !== null || a.uAniso) return a;
      assumedB = true;
      return { ...a, uIso: DEFAULT_B / (8 * Math.PI ** 2) };
    }),
  };
  const dMin = (wavelength / 2) * 1.0001;
  const real = reflections(
    crystal,
    factors,
    dMin,
    (el, s2) => xrayScattering(factors[el] as FormFactor, s2) + (dispersion[el]?.[0] ?? 0),
  );
  const imaginary = reflections(crystal, factors, dMin, (el) => dispersion[el]?.[1] ?? 0);
  const rad = Math.PI / 180;
  const [ca, cb, cg] = [cell.alpha, cell.beta, cell.gamma].map((v) => Math.cos(v * rad)) as [
    number,
    number,
    number,
  ];
  const volume =
    cell.a * cell.b * cell.c * Math.sqrt(1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg);
  return {
    assumedB,
    lines: real.map((line) => {
      const theta = Math.asin(wavelength / (2 * line.d));
      const extra = imaginary.find((i) => Math.abs(i.d - line.d) < 1e-6 * line.d)?.mf2 ?? 0;
      return {
        hkl: line.hkl,
        d: line.d,
        twoTheta: (2 * theta) / rad,
        r: ((line.mf2 + extra) * lorentzPolarisation(theta) * polarisation(theta)) / volume ** 2,
      };
    }),
  };
}

export interface ComparedLine {
  /** Integrated intensity and its uncertainty, any one unit. */
  intensity: number;
  sigma: number;
  r: number;
}

export interface VolumeFraction {
  id: string;
  /** 0 to 1. */
  fraction: number;
  sigma: number;
  lines: number;
  /** Relative standard deviation of I/R over the lines; NaN with one line. */
  scatter: number;
}

/**
 * Volume fractions from the lines of two or more phases. `undetected` is C, the volume fraction of
 * phases without a line here (0 to 1). The uncertainty of each mean I/R is the larger of the
 * counting (fit) uncertainty and the standard error from the scatter between lines, which is
 * what preferred orientation shows up in.
 */
export function volumeFractions(
  phases: readonly { id: string; lines: readonly ComparedLine[] }[],
  undetected = 0,
): { ok: true; fractions: VolumeFraction[] } | { ok: false; reason: string } {
  if (phases.length < 2) return { ok: false, reason: 'Two phases are needed.' };
  const empty = phases.filter((p) => p.lines.length === 0);
  if (empty.length > 0)
    return {
      ok: false,
      reason: 'Every phase needs at least one fitted peak that belongs to it alone.',
    };
  if (!(undetected >= 0 && undetected < 1))
    return {
      ok: false,
      reason: 'The volume fraction of other phases must be from 0 to below 100 %.',
    };
  const means = phases.map(({ id, lines }) => {
    const q = lines.map((l) => l.intensity / l.r);
    const n = q.length;
    const mean = q.reduce((s, v) => s + v, 0) / n;
    const fit = Math.sqrt(lines.reduce((s, l) => s + (l.sigma / l.r) ** 2, 0)) / n;
    const sd = n > 1 ? Math.sqrt(q.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : NaN;
    return {
      id,
      n,
      mean,
      sigma: n > 1 ? Math.max(fit, sd / Math.sqrt(n)) : fit,
      scatter: sd / mean,
    };
  });
  const total = means.reduce((s, m) => s + m.mean, 0);
  if (!(total > 0)) return { ok: false, reason: 'The peaks have no intensity.' };
  const known = 1 - undetected;
  return {
    ok: true,
    fractions: means.map((m, i) => {
      const x = m.mean / total;
      // ∂x_i/∂q_i = (1 − x_i)/Σ,  ∂x_i/∂q_j = −x_i/Σ
      const variance = means.reduce(
        (s, other, j) => s + (((i === j ? 1 - x : x) * other.sigma) / total) ** 2,
        0,
      );
      return {
        id: m.id,
        fraction: known * x,
        sigma: known * Math.sqrt(variance),
        lines: m.n,
        scatter: m.scatter,
      };
    }),
  };
}
