import { matchSpectra, type Curve, type MatchScore } from '../../core/ftir/match';
import { toAbsorbance } from '../../core/ftir/process';
import type { FtirSpectrum } from '../../core/ftir/types';

export interface MatchRow {
  reference: FtirSpectrum;
  /** Its absorbance as read, without any processing. */
  curve: Curve;
  /** Null when it shares too little of the range. */
  score: MatchScore | null;
}

/** Every reference with its scores against a processed spectrum, best first. */
export function matchRows(
  sample: Curve,
  references: readonly FtirSpectrum[],
  fromCm: number | null,
  toCm: number | null,
): MatchRow[] {
  const ends = [fromCm ?? -Infinity, toCm ?? Infinity].sort((a, b) => a - b);
  return references
    .map((reference) => {
      const curve = {
        wavenumber: reference.wavenumber,
        absorbance: toAbsorbance(reference.values, reference.kind, reference.scale),
      };
      return { reference, curve, score: matchSpectra(sample, curve, ends[0], ends[1]) };
    })
    .sort((a, b) => (b.score?.spectrum ?? -2) - (a.score?.spectrum ?? -2));
}
