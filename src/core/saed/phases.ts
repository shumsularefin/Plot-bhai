/*
 * Comparing measured ring spacings with the lines of candidate phases.
 *
 * Each measured ring is given the line of the phase whose d-spacing is nearest, when the
 * relative difference |d_obs − d_calc| / d_calc is within the tolerance. Ring radii on SAED
 * patterns are commonly good to 1–2 % (camera length and lens distortion), against about 0.1 %
 * in XRD, so the default tolerance is 2 %; closely spaced lines then cannot be told apart, and
 * every line within the tolerance is listed with the ring.
 *
 * A phase is judged by:
 *  - explained: the fraction of the measured rings it accounts for;
 *  - missing: lines it predicts, with a kinematic ring intensity of at least 20 % of its
 *    strongest line, inside the measured range of d but not seen on the pattern;
 *  - the mean relative difference of the explained rings.
 * Phases are ranked by explained − 0.5 × (missing strong lines / strong lines in range), a score
 * of my own choosing that rewards explaining the pattern and penalises predicted rings that are
 * absent; then by the mean difference.
 *
 * Lattice parameters from the matched rings use the least squares of core/xrd/reference/lattice.ts
 * on 1/d² (positions expressed as 2θ for a nominal wavelength, which drops out of 1/d²).
 */

import { crystalFromStored } from '../xrd/structure/geometry';
import { latticeSystemOf, refineLattice, type LatticeOutcome } from '../xrd/reference/lattice';
import { reflections, type FormFactors } from '../xrd/reference/powder';
import type { ReferencePhase } from '../xrd/reference/types';
import { electronScattering, ringIntensities, type ElectronLine } from './electron';

/** Lines are calculated down to this d-spacing (Å), finer than any ring on a usual SAED pattern. */
export const SAED_D_MIN = 0.7;

export const DEFAULT_TOLERANCE_PERCENT = 2;

/** Kinematic ring intensity (strongest = 100) from which a predicted ring counts as strong. */
export const STRONG_LINE = 20;

/**
 * The lines of a phase for electrons: from its structure with electron scattering factors when
 * the structure is known, otherwise the stored line positions with no intensities.
 */
export function electronLines(
  phase: ReferencePhase,
  factors: FormFactors,
  dMin = SAED_D_MIN,
): { lines: ElectronLine[]; fromStructure: boolean } {
  if (phase.structure && phase.structure.atoms.length > 0) {
    try {
      const crystal = crystalFromStored(phase.cell, phase.structure);
      const lines = reflections(crystal, factors, dMin, (element, s2) =>
        electronScattering(element, s2, factors),
      ).map((l) => ({ d: l.d, multiplicity: l.multiplicity, mf2: l.mf2, hkl: l.hkl }));
      if (lines.length > 0) return { lines: ringIntensities(lines), fromStructure: true };
    } catch {
      // Fall back to the stored positions below.
    }
  }
  return {
    lines: phase.peaks
      .filter((p) => p.d >= dMin)
      .map((p) => ({ d: p.d, multiplicity: p.m, mf2: null, intensity: null, hkl: p.hkl })),
    fromStructure: false,
  };
}

export interface RingAssignment {
  /** Index of the ring in the measured list. */
  ring: number;
  /** Lines within the tolerance, nearest first. */
  lines: { line: ElectronLine; differencePercent: number }[];
}

export interface PhaseMatch {
  /** One entry per measured ring, in order; `lines` is empty for a ring this phase does not explain. */
  rings: RingAssignment[];
  explained: number;
  /** Strong predicted lines in the measured d range with no ring. */
  missing: ElectronLine[];
  strongInRange: number;
  /** Mean |Δd/d| (percent) of the explained rings, null when none is explained. */
  meanDifference: number | null;
  score: number;
}

/** Matches measured d-spacings (Å) against a phase's lines. */
export function matchRings(
  measured: readonly number[],
  lines: readonly ElectronLine[],
  tolerancePercent: number,
): PhaseMatch {
  const tol = tolerancePercent / 100;
  const rings: RingAssignment[] = measured.map((d, ring) => ({
    ring,
    lines: lines
      .map((line) => ({ line, differencePercent: (100 * (d - line.d)) / line.d }))
      .filter((m) => Math.abs(m.differencePercent) <= tolerancePercent)
      .sort((p, q) => Math.abs(p.differencePercent) - Math.abs(q.differencePercent)),
  }));
  const explainedRings = rings.filter((r) => r.lines.length > 0);
  const explained = measured.length > 0 ? explainedRings.length / measured.length : 0;
  const meanDifference =
    explainedRings.length > 0
      ? explainedRings.reduce(
          (s, r) => s + Math.abs((r.lines[0] as { differencePercent: number }).differencePercent),
          0,
        ) / explainedRings.length
      : null;
  const dMax = measured.length > 0 ? Math.max(...measured) * (1 + tol) : 0;
  const dMin = measured.length > 0 ? Math.min(...measured) * (1 - tol) : 0;
  const strong = lines.filter(
    (l) => l.intensity !== null && l.intensity >= STRONG_LINE && l.d <= dMax && l.d >= dMin,
  );
  const missing = strong.filter((l) => !measured.some((d) => Math.abs(d - l.d) / l.d <= tol));
  const score = explained - (strong.length > 0 ? (0.5 * missing.length) / strong.length : 0);
  return { rings, explained, missing, strongInRange: strong.length, meanDifference, score };
}

/** Largest calibration error searched by {@link calibrationCheck}, percent. */
export const CALIBRATION_SEARCH_PERCENT = 8;

export interface CalibrationCheck {
  /** Multiply every measured d by this to match the phase best (1 = calibration as given). */
  factor: number;
  match: PhaseMatch;
}

/**
 * The calibration that suits a phase best. Scale bars and nominal camera lengths are often off by
 * a few percent (the camera length changes with the objective lens current and specimen height;
 * Williams and Carter, chapter 9), which shifts every ring by the same factor and can push the
 * rings of the right phase outside a 2 % tolerance. Every measured d is multiplied by factors k
 * from 1 − 8 % to 1 + 8 % in steps of 0.1 %; the best score is kept, and k is the middle of the
 * widest run of factors with that score (the match is flat over a range about as wide as the
 * tolerance). Returns null when no factor beats the calibration as given by at least `minGain`.
 *
 * The factor is a check, not a calibration: a phase with many lines will fit some factor, so it is
 * only meaningful for a phase already expected in the sample, and a cell refined after applying it
 * is tied to that phase's own cell.
 */
export function calibrationCheck(
  measured: readonly number[],
  lines: readonly ElectronLine[],
  tolerancePercent: number,
  minGain = 0.15,
): CalibrationCheck | null {
  if (measured.length < 3 || lines.length === 0) return null;
  const base = matchRings(measured, lines, tolerancePercent);
  const steps = CALIBRATION_SEARCH_PERCENT * 10;
  const scores: number[] = [];
  for (let i = -steps; i <= steps; i++)
    scores.push(
      matchRings(
        measured.map((d) => d * (1 + i / 1000)),
        lines,
        tolerancePercent,
      ).score,
    );
  const best = Math.max(...scores);
  let bestRun = { start: 0, length: 0 };
  for (let i = 0; i < scores.length;) {
    if ((scores[i] as number) < best - 1e-9) {
      i++;
      continue;
    }
    let j = i;
    while (j < scores.length && (scores[j] as number) >= best - 1e-9) j++;
    if (j - i > bestRun.length) bestRun = { start: i, length: j - i };
    i = j;
  }
  if (best < base.score + minGain) return null;
  const factor = 1 + (bestRun.start - steps + (bestRun.length - 1) / 2) / 1000;
  return {
    factor,
    match: matchRings(
      measured.map((d) => d * factor),
      lines,
      tolerancePercent,
    ),
  };
}

/** Nominal wavelength (Å) for expressing d as 2θ in the lattice least squares; it cancels out. */
const NOMINAL_WAVELENGTH = 0.5;

/**
 * Cell edges of a phase refined from the rings it explains (nearest line of each). Needs a
 * cubic, tetragonal, hexagonal or orthorhombic cell and at least as many rings as edges.
 */
export function ringLattice(
  phase: ReferencePhase,
  measured: readonly number[],
  match: PhaseMatch,
): LatticeOutcome {
  const system = latticeSystemOf(phase.crystalSystem, phase.cell);
  // The few rings of a pattern cannot fix the four parameters of a monoclinic cell.
  if (!system || system === 'monoclinic')
    return {
      ok: false,
      reason: `Lattice parameters can be refined for cubic, tetragonal, hexagonal and orthorhombic cells; this phase is ${phase.crystalSystem}.`,
    };
  const peaks = match.rings
    .filter((r) => r.lines.length > 0)
    .map((r) => {
      const d = measured[r.ring] as number;
      const hkl = (r.lines[0] as { line: ElectronLine }).line.hkl[0] as [number, number, number];
      return {
        twoTheta: (2 * Math.asin(NOMINAL_WAVELENGTH / (2 * d)) * 180) / Math.PI,
        hkl,
      };
    });
  return refineLattice(system, peaks, NOMINAL_WAVELENGTH, false);
}
