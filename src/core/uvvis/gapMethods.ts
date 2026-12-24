/*
 * The band gap of one spectrum read in every way this site knows, side by side. The methods answer
 * slightly different questions (see crossChecks.ts and tauc.ts), so their spread is a more honest
 * uncertainty than that of any single straight-line fit.
 */

export type GapReading =
  | 'axis'
  | 'subtract-baseline'
  | 'baseline-crossing'
  | 'cody'
  | 'sigmoid'
  | 'derivative'
  | 'log-derivative';

export const GAP_READING_NAMES: Record<GapReading, string> = {
  axis: 'Tauc, axis intercept',
  'subtract-baseline': 'Tauc, sub-gap baseline subtracted',
  'baseline-crossing': 'Tauc, crossing with the sub-gap baseline',
  cody: 'Cody plot',
  sigmoid: 'Sigmoid fit of the edge',
  derivative: 'Steepest point (maximum of dS/dE)',
  'log-derivative': 'Steepest point, logarithmic (maximum of d ln S/dE)',
};

export interface GapEstimate {
  reading: GapReading;
  egEv: number | null;
  /** Fit uncertainty, eV; null when the method gives none. */
  sigma: number | null;
  /** Counts towards the spread; `why` says why not. */
  counted: boolean;
  why: string;
}

export interface GapConsensus {
  /** The recommended value: the Tauc gap in use for the spectrum, eV. */
  egEv: number;
  /**
   * The larger of its fit uncertainty and half the distance between the lowest and the highest
   * counted method, the recommended value included. Null when no other method could be counted.
   */
  uncertainty: number | null;
  lowest: number;
  highest: number;
  /** Methods counted, the recommended one included. */
  methods: number;
}

/** Recommended band gap and its spread over the counted methods; null without a Tauc gap in use. */
export function gapConsensus(
  used: { egEv: number; egSigma: number } | null,
  estimates: readonly GapEstimate[],
): GapConsensus | null {
  if (!used) return null;
  const values = estimates.flatMap((e) => (e.counted && e.egEv !== null ? [e.egEv] : []));
  // The value in use is normally one of the listed readings already; it is not counted twice.
  const own = values.some((v) => Math.abs(v - used.egEv) < 1e-9);
  const all = own ? values : [...values, used.egEv];
  const lowest = Math.min(...all);
  const highest = Math.max(...all);
  return {
    egEv: used.egEv,
    uncertainty:
      all.length > 1
        ? Math.max(Number.isFinite(used.egSigma) ? used.egSigma : 0, (highest - lowest) / 2)
        : null,
    lowest,
    highest,
    methods: all.length,
  };
}
