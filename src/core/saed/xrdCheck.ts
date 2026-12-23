/*
 * SAED against XRD for one sample: does the electron diffraction pattern agree with the powder
 * pattern about a phase?
 *
 * Two things are compared, both as relative differences (SAED − XRD) / XRD in percent:
 *  - the d-spacings of the lines (same hkl of the same phase) that both techniques measured;
 *  - the refined cell edges, when both techniques gave some.
 * An error in the camera length or the scale bar multiplies every d-spacing of the SAED pattern by
 * the same factor, so it appears as the mean difference, while the scatter of the differences
 * about that mean does not depend on it. Ring radii are commonly good to 1 to 2 % against about
 * 0.1 % in XRD (see phases.ts), so the XRD values serve as the reference and the uncertainty of
 * the comparison is that of the SAED calibration: the tolerance set for the ring match.
 *
 * What it cannot show: both techniques were matched to a reference pattern first, so agreement
 * means that they are consistent, not that the phase is proven. SAED also samples a very
 * small area, so a phase seen by one technique only is not a contradiction.
 */

import { parseFormula } from '../xrd/reference/search';
import type { ReferencePhase } from '../xrd/reference/types';

/** Two reference cells further apart than this (percent) are not taken as the same phase. */
const SAME_CELL_PERCENT = 5;

/** The formula with the element counts divided by the smallest one, for comparing two sources. */
function composition(formula: string): Map<string, number> | null {
  const counts = parseFormula(formula);
  if (!counts) return null;
  const least = Math.min(...Object.values(counts));
  return new Map(Object.entries(counts).map(([element, n]) => [element, n / least]));
}

type PhaseIdentity = Pick<ReferencePhase, 'id' | 'codId' | 'formula' | 'spaceGroup' | 'cell'>;

/**
 * True when two reference phases (possibly from different sources) describe the same crystal
 * structure in the same setting, so that their (hkl) can be compared: the same entry, or the same
 * composition and space group with every cell edge within 5 % and every angle within 1°.
 */
export function samePhase(p: PhaseIdentity, q: PhaseIdentity): boolean {
  if (p.id === q.id || (p.codId !== null && p.codId === q.codId)) return true;
  if (p.spaceGroup.number !== q.spaceGroup.number) return false;
  const a = composition(p.formula);
  const b = composition(q.formula);
  if (!a || !b || a.size !== b.size) return false;
  for (const [element, n] of a) if (Math.abs((b.get(element) ?? 0) - n) > 0.02 * n) return false;
  return (
    (['a', 'b', 'c'] as const).every(
      (e) => Math.abs(p.cell[e] - q.cell[e]) <= (SAME_CELL_PERCENT / 100) * q.cell[e],
    ) && (['alpha', 'beta', 'gamma'] as const).every((e) => Math.abs(p.cell[e] - q.cell[e]) <= 1)
  );
}

export interface MeasuredLine {
  /** d-spacing, Å. */
  d: number;
  /** Every (hkl) of the reference line it was matched to. */
  hkl: readonly (readonly [number, number, number])[];
}

export interface DSpacingCheck {
  /** Lines measured by both techniques. */
  common: { hkl: readonly [number, number, number]; saed: number; xrd: number; percent: number }[];
  /** Mean of the relative differences, percent: mostly the calibration error of the SAED pattern. */
  mean: number;
  /** Sample standard deviation of the differences about the mean, percent; null for fewer than 2. */
  sd: number | null;
  /** Largest |difference|, percent. */
  largest: number;
}

const sameHkl = (p: readonly number[], q: readonly number[]) => p.every((v, i) => v === q[i]);

/** Compares the lines both techniques matched to the same (hkl); null when they share none. */
export function compareSpacings(
  saed: readonly MeasuredLine[],
  xrd: readonly MeasuredLine[],
): DSpacingCheck | null {
  const common = saed.flatMap((ring) => {
    const line = xrd.find((x) => x.hkl.some((p) => ring.hkl.some((q) => sameHkl(p, q))));
    const hkl = line?.hkl[0];
    return line && hkl
      ? [{ hkl, saed: ring.d, xrd: line.d, percent: (100 * (ring.d - line.d)) / line.d }]
      : [];
  });
  if (common.length === 0) return null;
  const mean = common.reduce((s, c) => s + c.percent, 0) / common.length;
  const sd =
    common.length > 1
      ? Math.sqrt(common.reduce((s, c) => s + (c.percent - mean) ** 2, 0) / (common.length - 1))
      : null;
  return { common, mean, sd, largest: Math.max(...common.map((c) => Math.abs(c.percent))) };
}
