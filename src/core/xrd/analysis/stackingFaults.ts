/*
 * Stacking (deformation) and twin (growth) fault probabilities of a face-centred cubic metal from
 * peak positions and size broadening, by Warren's theory:
 *   B. E. Warren, X-ray Diffraction, Addison-Wesley (1969; Dover reprint 1990), chapter 13;
 *   B. E. Warren and E. P. Warekois, Acta Metall. 3 (1955) 473–479.
 *
 * α is the probability of finding a deformation fault between two neighbouring (111) layers
 * (1/α layers between faults on average), β that of a twin fault. Only the components of a powder
 * line with h + k + l = L₀ ≠ 3N are affected. With u and b the numbers of unaffected and
 * affected components and h₀² = h² + k² + l²:
 *
 *   peak shift       Δ(2θ)° = (90 √3 α tan θ / π²) · G,    G = Σ_b (±) L₀ / [h₀² (u + b)]
 *                    (+ for L₀ = 3N + 1, − for L₀ = 3N − 1)
 *   size broadening  1/D_eff = 1/D + (1.5 α + β) V / a,     V = Σ_b |L₀| / [h₀ (u + b)]
 *
 * G and V are summed from these definitions here, not taken from a table. The theory is for
 * faults that are few and spread evenly; Velterop et al., J. Appl. Cryst. 33 (2000) 296–306,
 * discuss its limits.
 *
 * Stacking faults move (111) up and (200) down in angle, unlike a change of the cell or a
 * displaced sample, so the cell edge, the displacement and α are refined together (refineLattice)
 * instead of from one pair of peaks and an annealed standard.
 *
 * The equation gives the mean shift of the components of a line. In (111), (200), (222) and (400)
 * the affected components, at least three quarters of the line, all move by the same amount, so
 * the fitted peak follows it. In (220), (311) and higher lines the components move apart, and the
 * maximum of the peak stays behind the mean by a third or more (seen in a simulation of faulted
 * stacks, tests/xrd-powder-extras.test.ts). Those lines are left out.
 */

import {
  refineLattice,
  type Estimate,
  type LatticeFit,
  type LatticePeak,
  type ShiftTerm,
} from '../reference/lattice.ts';
import { EXTRAPOLATION } from '../reference/extrapolate.ts';

const DEG = Math.PI / 180;

type Hkl = readonly [number, number, number];

/** Peak shift factor G and broadening factor V of the fcc powder line that contains (hkl). */
export function faultFactors([h, k, l]: Hkl): { shift: number; broadening: number } {
  const n = h * h + k * k + l * l;
  const top = Math.ceil(Math.sqrt(n));
  let count = 0;
  let shift = 0;
  let broadening = 0;
  // Every (hkl) of the line, so that lines such as (333)/(511) are averaged as they are measured.
  for (let i = -top; i <= top; i++)
    for (let j = -top; j <= top; j++)
      for (let m = -top; m <= top; m++) {
        if (i * i + j * j + m * m !== n) continue;
        const parity = Math.abs(i) % 2;
        if (Math.abs(j) % 2 !== parity || Math.abs(m) % 2 !== parity) continue;
        count++;
        const layer = i + j + m;
        const rest = ((layer % 3) + 3) % 3;
        if (rest === 0) continue;
        shift += (rest === 1 ? layer : -layer) / n;
        broadening += Math.abs(layer) / Math.sqrt(n);
      }
  return { shift: shift / count, broadening: broadening / count };
}

/** Degrees 2θ of peak shift per unit of α. */
export const faultShift = (twoThetaDeg: number, hkl: Hkl): number =>
  ((90 * Math.sqrt(3)) / Math.PI ** 2) *
  Math.tan((twoThetaDeg * DEG) / 2) *
  faultFactors(hkl).shift;

/** Above this α the faults are no longer few, and the linear theory is stretched. */
export const FEW_FAULTS = 0.05;

export interface StackingFaults {
  alpha: Estimate;
  /** Mean number of (111) layers between deformation faults, 1/α; null when α is not significant. */
  layers: number | null;
  /** α is at least twice its uncertainty. */
  significant: boolean;
  fit: LatticeFit;
  /** Specimen displacement over goniometer radius, refined with α. */
  displacement: Estimate;
  points: { hkl: Hkl; twoTheta: number; predicted: number; observed: number }[];
  notes: string[];
}

/** h² + k² + l² of the lines whose fitted position follows the theory: 111, 200, 222, 400. */
export const FAULT_LINES: readonly number[] = [3, 4, 12, 16];

/**
 * α from the indexed peaks of an fcc phase (positions in degrees 2θ, λ in Å). Uses the lines
 * FAULT_LINES and needs three of them for a, the displacement and α. A negative α has no meaning in
 * the theory and is refused when it is more than twice its uncertainty below zero.
 */
export function stackingFaults(
  indexed: readonly LatticePeak[],
  wavelength: number,
): { ok: true; result: StackingFaults } | { ok: false; reason: string } {
  const norm = ({ hkl: [h, k, l] }: LatticePeak) => h * h + k * k + l * l;
  const peaks = indexed.filter((p) => FAULT_LINES.includes(norm(p)));
  const lines = new Set(peaks.map(norm));
  if (lines.size < 3)
    return {
      ok: false,
      reason: `Three of the peaks (111), (200), (222) and (400) are needed, for the cell, the sample displacement and the fault probability; there ${lines.size === 1 ? 'is' : 'are'} ${lines.size}.`,
    };
  const displacement: ShiftTerm = {
    name: 'the sample displacement',
    shape: (t) => {
      const theta = (t * DEG) / 2;
      return (-2 * Math.tan(theta) * EXTRAPOLATION.displacement(theta)) / DEG;
    },
  };
  const faults: ShiftTerm = { name: 'the fault probability', shape: faultShift };
  const outcome = refineLattice('cubic', peaks, wavelength, [displacement, faults]);
  if (!outcome.ok) return outcome;
  const { fit } = outcome;
  if (!Number.isFinite(fit.shifts[1]?.sigma))
    return {
      ok: false,
      reason: 'The peak positions have no uncertainties, so the shifts cannot be judged.',
    };
  const [s, alpha] = fit.shifts as [Estimate, Estimate];
  if (alpha.value < -2 * alpha.sigma)
    return {
      ok: false,
      reason: `The peaks are shifted the opposite way to stacking faults (α = ${alpha.value.toFixed(4)} ± ${alpha.sigma.toFixed(4)}). Residual stress, a second phase under a peak or a wrong index can do this, so no fault probability is given.`,
    };
  const significant = alpha.value >= 2 * alpha.sigma;
  const notes: string[] = [];
  if (!significant)
    notes.push(
      `The peak positions show no stacking faults: α is within twice its uncertainty of zero, so it is below about ${(Math.max(alpha.value, 0) + 2 * alpha.sigma).toFixed(4)}.`,
    );
  if (alpha.value > FEW_FAULTS)
    notes.push(
      `Warren's theory is for few faults. Above α ≈ ${FEW_FAULTS} the value is only a rough guide.`,
    );
  if (fit.dof === 0)
    notes.push(
      'There is no spare peak to check the result with. Measuring (111), (200), (222) and (400) gives one.',
    );
  notes.push(
    'Residual stress also shifts peaks by different amounts in different directions and can imitate stacking faults. Loose powder or filings avoid this; for a solid piece compare with an annealed one.',
  );
  return {
    ok: true,
    result: {
      alpha,
      layers: significant ? 1 / alpha.value : null,
      significant,
      fit,
      displacement: s,
      points: peaks.map((p, i) => {
        const predicted = alpha.value * faultShift(p.twoTheta, p.hkl);
        return {
          hkl: p.hkl,
          twoTheta: p.twoTheta,
          predicted,
          observed: predicted + (fit.residuals[i] as number),
        };
      }),
      notes,
    },
  };
}

/**
 * 1.5α + β and the twin fault probability β from the area-weighted sizes along [111] and [100]
 * (any one length unit, the same as that of the cell edge a), which see different fault densities:
 *   1.5α + β = a (1/D₁₀₀ − 1/D₁₁₁) / (V₂₀₀ − V₁₁₁).
 * It assumes that the crystallites themselves are as long in both directions.
 */
export function twinFaults(
  size111: Estimate,
  size100: Estimate,
  a: number,
  alpha: Estimate,
): { compound: Estimate; beta: Estimate } {
  const scale = a / (faultFactors([2, 0, 0]).broadening - faultFactors([1, 1, 1]).broadening);
  const compound = {
    value: scale * (1 / size100.value - 1 / size111.value),
    sigma:
      scale * Math.hypot(size100.sigma / size100.value ** 2, size111.sigma / size111.value ** 2),
  };
  return {
    compound,
    beta: {
      value: compound.value - 1.5 * alpha.value,
      sigma: Math.hypot(compound.sigma, 1.5 * alpha.sigma),
    },
  };
}
