/*
 * Semi-quantitative phase amounts by the reference intensity ratio (RIR) method.
 *
 * I/Ic of a phase is the intensity of its strongest line divided by that of the strongest corundum
 * line in a 1:1 mixture by weight. For a flat, thick sample (Bragg–Brentano) the calculated value
 * follows from the structure (Hubbard, Evans & Smith, J. Appl. Cryst. 9 (1976) 169–174):
 *   P = max_k [ Σ|F|² · LP(θ) ]_k / (V² ρ),     I/Ic = P(phase) / P(corundum)
 * with V the cell volume (Å³), ρ the density (g cm⁻³) and Σ|F|² over the reflections of a line.
 *
 * When every phase of the mixture is crystalline and accepted, the weight fractions are
 * (Chung, J. Appl. Cryst. 7 (1974) 526–531; review: Hubbard & Snyder, Powder Diffr. 3 (1988) 74–77)
 *   W_a = (S_a / R_a) / Σ_b (S_b / R_b)
 * where S_a is the integrated intensity of the strongest line of phase a and R_a its I/Ic.
 *
 * S_a comes from the whole pattern: every phase is drawn as a full profile with its own width,
 * zero shift and cell strain, and the scales are fitted together by least squares, so overlapped
 * lines are shared. The standard uncertainty is from the scatter of the line heights about the
 * calculated ones (preferred orientation, overlap, counting) and leaves out the error of I/Ic.
 */
import type { LibraryPhase } from './library.ts';
import { linesAt, type LineAt } from './library.ts';
import type { Placement, PreparedPattern } from './identify.ts';
import { lorentzPolarisation } from './powder.ts';
import { fitScales, simulateProfile } from './simulate.ts';

/** max[Σ|F|²·LP] / (V²ρ) of a structure: lines with d (Å) and Σ|F|², cell volume (Å³), density. */
export function scatteringPower(
  lines: readonly { d: number; mf2: number }[],
  volume: number,
  density: number,
  wavelength: number,
): number {
  let max = 0;
  for (const { d, mf2 } of lines) {
    const s = wavelength / (2 * d);
    if (s < 1) max = Math.max(max, mf2 * lorentzPolarisation(Math.asin(s)));
  }
  return max / (volume * volume * density);
}

export interface FittedPhase extends Placement {
  phase: LibraryPhase;
  /** Peak width used for this phase, degrees 2θ. */
  fwhm: number;
  /** Integrated intensity of the strongest line, arbitrary units common to all phases. */
  area: number;
  /** Relative standard uncertainty of the area, or null when fewer than 3 lines show it. */
  relativeError: number | null;
}

export interface PhaseFit {
  phases: FittedPhase[];
  /** Calculated pattern of all phases. */
  calculated: Float64Array;
  /**
   * The same with every line raised or lowered to the measured height within a factor of 2.5, so
   * that preferred orientation of an accepted phase is not mistaken for another phase.
   */
  explained: Float64Array;
}

const ETA = 0.5;

interface Shape {
  shift: number;
  strain: number;
  fwhm: number;
}

/** Fits the accepted phases together to the prepared pattern. */
export function fitPhases(
  pattern: PreparedPattern,
  accepted: readonly { phase: LibraryPhase; placement: Placement }[],
  options: {
    wavelength: number;
    storedWavelength: number;
    kAlpha2: { wavelength: number; ratio: number } | null;
  },
): PhaseFit {
  const { x, y, noise } = pattern;
  const n = x.length;
  if (accepted.length === 0)
    return { phases: [], calculated: new Float64Array(n), explained: new Float64Array(n) };
  const kAlpha2 = options.kAlpha2 && {
    lambda1: options.wavelength,
    lambda2: options.kAlpha2.wavelength,
    ratio: options.kAlpha2.ratio,
  };
  const lines = accepted.map(({ phase }) =>
    linesAt(phase.lines, options.wavelength, options.storedWavelength),
  );
  const moved = (k: number, s: Shape): LineAt[] =>
    (lines[k] as LineAt[]).map((l) => {
      const sine = Math.sin((l.twoTheta * Math.PI) / 360) / (1 + s.strain / 100);
      return { ...l, twoTheta: (Math.asin(Math.min(sine, 1)) * 360) / Math.PI };
    });
  const draw = (k: number, s: Shape) =>
    simulateProfile(
      moved(k, s).map((l) => ({ ...l, d: l.line.d, multiplicity: 1, mf2: 0, hkl: [] })),
      x,
      { fwhmDeg: s.fwhm, eta: ETA, shiftDeg: s.shift, kAlpha2 },
    );
  const shapes: Shape[] = accepted.map(({ placement }) => ({
    shift: placement.shift,
    strain: placement.strain,
    fwhm: pattern.fwhm,
  }));
  const profiles = shapes.map((s, k) => draw(k, s));
  let scales = fitScales(y, profiles);
  const misfit = () => {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      let calc = 0;
      for (let k = 0; k < profiles.length; k++)
        calc += (scales[k] as number) * ((profiles[k] as Float64Array)[i] as number);
      sum += ((y[i] as number) - calc) ** 2;
    }
    return sum;
  };
  let best = misfit();
  // One value at a time, with shrinking steps, until nothing improves the fit.
  const sizes: Shape = { shift: 0.04, strain: 0.08, fwhm: pattern.fwhm * 0.3 };
  for (let round = 0; round < 6; round++) {
    for (let k = 0; k < shapes.length; k++)
      for (const key of ['shift', 'strain', 'fwhm'] as const)
        for (const sign of [1, -1])
          for (let go = 0; go < 4; go++) {
            const before = shapes[k] as Shape;
            const next = { ...before, [key]: before[key] + sign * sizes[key] };
            if (next.fwhm < 0.3 * pattern.fwhm || next.fwhm > 5 * pattern.fwhm) break;
            const profile = profiles[k] as Float64Array;
            const oldScales = scales;
            profiles[k] = draw(k, next);
            scales = fitScales(y, profiles);
            const value = misfit();
            if (value < best * (1 - 1e-6)) {
              best = value;
              shapes[k] = next;
            } else {
              profiles[k] = profile;
              scales = oldScales;
              break;
            }
          }
    for (const key of ['shift', 'strain', 'fwhm'] as const) sizes[key] /= 2;
  }

  const calculated = new Float64Array(n);
  profiles.forEach((p, k) => {
    for (let i = 0; i < n; i++)
      calculated[i] = (calculated[i] as number) + (scales[k] as number) * (p[i] as number);
  });
  const step = ((x[n - 1] as number) - (x[0] as number)) / (n - 1);
  const pointOf = (t: number) => {
    let i = Math.max(0, Math.min(n - 1, Math.round((t - (x[0] as number)) / step)));
    while (i > 0 && (x[i] as number) > t) i--;
    while (i < n - 1 && (x[i] as number) < t) i++;
    return i;
  };
  const explained = new Float64Array(n);
  const phases = accepted.map(({ phase }, k): FittedPhase => {
    const shape = shapes[k] as Shape;
    const scale = scales[k] as number;
    const ratios: { r: number; w: number }[] = [];
    const adjusted: LineAt[] = [];
    for (const line of moved(k, shape)) {
      const position = line.twoTheta + shape.shift;
      if (position < (x[0] as number) || position > (x[n - 1] as number)) continue;
      const i = pointOf(position);
      const calc = calculated[i] as number;
      const own = scale * ((profiles[k] as Float64Array)[i] as number);
      const seen = calc > 0 ? (y[i] as number) / calc : 1;
      adjusted.push({ ...line, intensity: line.intensity * Math.min(2.5, Math.max(0.4, seen)) });
      if (own > 0.7 * calc && own > 5 * (noise[i] as number))
        ratios.push({ r: ((y[i] as number) - calc + own) / own, w: line.intensity });
    }
    const part = simulateProfile(
      adjusted.map((l) => ({ ...l, d: l.line.d, multiplicity: 1, mf2: 0, hkl: [] })),
      x,
      { fwhmDeg: shape.fwhm, eta: ETA, shiftDeg: shape.shift, kAlpha2 },
    );
    for (let i = 0; i < n; i++)
      explained[i] = (explained[i] as number) + scale * (part[i] as number);
    let relativeError: number | null = null;
    if (ratios.length >= 3) {
      const sumW = ratios.reduce((s, q) => s + q.w, 0);
      const mean = ratios.reduce((s, q) => s + q.w * q.r, 0) / sumW;
      const variance = ratios.reduce((s, q) => s + q.w * (q.r - mean) ** 2, 0) / sumW;
      const effective = sumW ** 2 / ratios.reduce((s, q) => s + q.w ** 2, 0);
      // Small-sample form of the standard error of a weighted mean.
      relativeError =
        mean > 0 ? Math.sqrt(variance / Math.max(effective - 1, 0.5)) / Math.abs(mean) : null;
    }
    return { phase, ...shape, scale, area: scale * shape.fwhm, relativeError };
  });
  return { phases, calculated, explained };
}

export interface PhaseAmount {
  codId: number;
  /** Weight percent of the crystalline part, normalised to 100. */
  percent: number;
  /** Standard uncertainty from the scatter of the lines, weight percent, or null. */
  error: number | null;
  rir: number;
}

export type AmountsResult = { ok: true; amounts: PhaseAmount[] } | { ok: false; reason: string };

/** Weight fractions by Chung's normalisation, or a plain reason why they cannot be given. */
export function phaseAmounts(phases: readonly FittedPhase[], anode: string | null): AmountsResult {
  if (phases.length < 2) return { ok: false, reason: 'Amounts need at least two accepted phases.' };
  if (anode === null)
    return {
      ok: false,
      reason:
        'I/Ic is only stored for the tube anodes (Cu, Co, Cr, Fe, Mo, Ag), not for your own wavelength, so no amounts are given.',
    };
  const missing = phases.filter((p) => !p.phase.rir?.[anode]);
  if (missing.length > 0)
    return {
      ok: false,
      reason: `No I/Ic can be calculated for ${missing.map((p) => p.phase.name).join(' and ')}, so no amounts are given.`,
    };
  const absent = phases.filter((p) => !(p.area > 0));
  if (absent.length > 0)
    return {
      ok: false,
      reason: `${absent.map((p) => p.phase.name).join(' and ')} got no intensity in the joint fit. Remove it from the accepted phases first.`,
    };
  const q = phases.map((p) => p.area / (p.phase.rir?.[anode] as number));
  const total = q.reduce((s, v) => s + v, 0);
  const w = q.map((v) => v / total);
  const known = phases.every((p) => p.relativeError !== null);
  return {
    ok: true,
    amounts: phases.map((p, k) => {
      const own = w[k] as number;
      // First-order propagation of independent relative errors u through W_a = q_a / Σ q.
      const variance = phases.reduce((s, o, j) => {
        const u = o.relativeError ?? 0;
        const c = j === k ? 1 - own : (w[j] as number);
        return s + (c * u) ** 2;
      }, 0);
      return {
        codId: p.phase.codId,
        percent: 100 * own,
        error: known ? 100 * own * Math.sqrt(variance) : null,
        rir: p.phase.rir?.[anode] as number,
      };
    }),
  };
}
