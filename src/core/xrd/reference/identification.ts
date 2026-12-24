/*
 * One round of phase identification: background, search over the library, and the joint fit and
 * semi-quantitative amounts of the phases accepted so far. The steps are described in identify.ts
 * and rir.ts; this file only puts them in order, for the worker and the tests.
 */
import { arplsBackground } from '../process/background.ts';
import { DEFAULT_PROCESSING } from '../process/pipeline.ts';
import {
  identify,
  MIN_PEAKS,
  NO_FILTER,
  preparePattern,
  type IdentifyOptions,
  type IdentifyResult,
  type PhaseMatch,
  type Placement,
} from './identify.ts';
import type { LibraryPhase } from './library.ts';
import { fitPhases, phaseAmounts, type AmountsResult, type FittedPhase } from './rir.ts';

export interface IdentificationInput {
  /** Degrees 2θ, increasing. */
  x: Float64Array;
  intensity: Float64Array;
  /** False when the background is still in the data: it is then removed here first. */
  backgroundRemoved: boolean;
  /** Tube anode for I/Ic, or null for a wavelength of the user's own. */
  anode: string | null;
  options: IdentifyOptions;
  /** COD IDs of the phases accepted so far, in order. */
  accepted: number[];
}

export type AcceptedPhase = FittedPhase &
  Pick<PhaseMatch, 'fom' | 'strength' | 'found' | 'expected'>;

export interface Identification extends IdentifyResult {
  accepted: AcceptedPhase[];
  amounts: AmountsResult;
}

export type IdentificationResult =
  { ok: true; identification: Identification } | { ok: false; reason: string };

/** Runs the search. Returns a plain reason when the pattern cannot support one. */
export function runIdentification(
  input: IdentificationInput,
  library: readonly LibraryPhase[],
  onProgress: (fraction: number) => void = () => {},
): IdentificationResult {
  const { x, options } = input;
  if (x.length < 50) return { ok: false, reason: 'The pattern has too few points to search.' };
  let intensity = input.intensity;
  if (!input.backgroundRemoved) {
    const step = ((x[x.length - 1] as number) - (x[0] as number)) / (x.length - 1);
    const background = arplsBackground(
      intensity,
      DEFAULT_PROCESSING.background.arplsWidthDeg,
      step,
    );
    intensity = intensity.map((v, i) => v - (background[i] as number));
  }
  const pattern = preparePattern(x, intensity, options.kAlpha2, options.wavelength);
  if (pattern.peaks.length < MIN_PEAKS)
    return {
      ok: false,
      reason:
        pattern.peaks.length === 0
          ? 'No peaks were found in this pattern, so there is nothing to identify.'
          : 'Only one peak was found. Many phases have a line at any one position, so a single peak cannot identify a phase.',
    };

  const placed: { phase: LibraryPhase; placement: Placement; match: PhaseMatch }[] = [];
  let fit = fitPhases(pattern, [], options);
  for (const codId of input.accepted) {
    const phase = library.find((p) => p.codId === codId);
    if (!phase) continue;
    const alone = { ...options, filter: NO_FILTER };
    // Placed on what the earlier phases leave, or on the whole pattern when they leave nothing.
    const match =
      identify(pattern, [phase], alone, placed.length > 0 ? fit.explained : null).matches[0] ??
      identify(pattern, [phase], alone).matches[0];
    if (!match) continue;
    placed.push({ phase, placement: match, match });
    fit = fitPhases(pattern, placed, options);
  }
  const result = identify(
    pattern,
    library,
    options,
    placed.length > 0 ? fit.explained : null,
    new Set(placed.map((p) => p.phase.codId)),
    onProgress,
  );
  return {
    ok: true,
    identification: {
      ...result,
      accepted: fit.phases.map((p, k) => {
        const { fom, strength, found, expected } = (placed[k] as { match: PhaseMatch }).match;
        return { ...p, fom, strength, found, expected };
      }),
      amounts: phaseAmounts(fit.phases, input.anode),
    },
  };
}
