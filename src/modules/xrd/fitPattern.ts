import type { FitOptions, PeakGuess } from '../../core/xrd/peaks/fit';
import type { ImprovedFit } from '../../core/xrd/peaks/improve';
import type { ProcessingResult, ProcessingSettings } from '../../core/xrd/process/pipeline';
import type { RadiationSettings } from '../../core/xrd/radiation';
import { stepStats } from '../../core/xrd/summary';
import { fitInputKey, fitOptionsFor, type PeakState } from './data';
import type { PeaksClient } from './peaksClient';

export interface PatternFit {
  /** The peak state to save: the fit, and the fitted peaks as the new starting positions. */
  state: PeakState;
  improved: ImprovedFit;
}

/**
 * Fits the peaks of one cleaned pattern, then keeps adding missed peaks and removing spurious
 * ones until every region fits or a change no longer improves the fit (improveFit). Null when
 * cancelled or failed.
 */
export async function fitPattern(
  client: PeaksClient,
  processed: Pick<ProcessingResult, 'twoTheta' | 'intensity'>,
  state: PeakState,
  processing: ProcessingSettings,
  radiation: RadiationSettings,
  onProgress: (text: string) => void,
  guesses: PeakGuess[] = state.guesses,
  fitOptions: FitOptions = state.fitOptions,
): Promise<PatternFit | null> {
  const improved = await client.improveFit(
    processed.twoTheta,
    processed.intensity,
    guesses,
    fitOptionsFor(fitOptions, processing, radiation),
    state.detection,
    stepStats(processed.twoTheta).median,
    (done, total, round) =>
      onProgress(
        round === 0
          ? `Fitting region ${done} of ${total}…`
          : `Improving the fit, round ${round}: region ${done} of ${total}…`,
      ),
  );
  if (!improved) return null;
  const { regions } = improved;
  // Editing and re-fitting continues from the fitted positions.
  const fitted = regions.flatMap((r) => r.peaks.map((p) => ({ center: p.center, width: p.fwhm })));
  const next = fitted.length > 0 ? fitted : guesses;
  const inputKey = fitInputKey(next, fitOptions, processing, radiation);
  return {
    state: { ...state, fitOptions, guesses: next, fit: { regions, inputKey } },
    improved,
  };
}
