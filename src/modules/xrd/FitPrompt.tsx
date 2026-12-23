import { useEffect, useRef, useState } from 'preact/hooks';
import { allRegionsFit } from '../../core/xrd/peaks/improve';
import type { ProcessingResult } from '../../core/xrd/process/pipeline';
import type { Pattern } from '../../core/xrd/types';
import type { StepContext } from '../../ui/wizard/types';
import { fitInputKey, peaksFor, processingFor, type XrdData } from './data';
import { fitPattern } from './fitPattern';
import { PeaksClient } from './peaksClient';
import { ProcessClient } from './processClient';
import { GoTo } from './GoTo';

/** Whether a pattern has a usable peak fit, and whether that fit still follows the settings. */
export function fitStatus(data: XrdData, id: string): 'none' | 'stale' | 'ready' {
  const state = peaksFor(data, id);
  if (!state.fit || state.fit.regions.every((r) => r.peaks.length === 0)) return 'none';
  const key = fitInputKey(state.guesses, state.fitOptions, processingFor(data, id), data.radiation);
  return state.fit.inputKey === key ? 'ready' : 'stale';
}

/**
 * Shown by the steps that read the peak fit when a pattern has none, or one made with other
 * settings: fits it here in one press (peaks found first when none were looked for yet), with the
 * settings of the Fit peaks step, and offers that step to check the result.
 */
export function FitPrompt({ data, update, pattern }: StepContext<XrdData> & { pattern: Pattern }) {
  const [progress, setProgress] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null);
  const latest = useRef(data);
  latest.current = data;
  const running = useRef<{ peaks: PeaksClient; process: ProcessClient } | null>(null);
  const stop = () => {
    running.current?.peaks.dispose();
    running.current?.process.dispose();
    running.current = null;
  };
  useEffect(() => stop, []);

  const status = fitStatus(data, pattern.id);
  const waiting = data.patterns.filter((p) => fitStatus(data, p.id) !== 'ready');

  const run = async (patterns: readonly Pattern[]) => {
    stop();
    setOutcome(null);
    const peaks = new PeaksClient();
    let deliver: (result: ProcessingResult | null) => void = () => undefined;
    const process = new ProcessClient((result) => deliver(result));
    const job = { peaks, process };
    running.current = job;
    let count = 0;
    let poor = 0;
    const failed: string[] = [];
    for (const p of patterns) {
      const name = patterns.length > 1 ? `${p.name}: ` : '';
      setProgress(`${name}Finding peaks…`);
      const { radiation } = latest.current;
      const processing = processingFor(latest.current, p.id);
      const cleaned = await new Promise<ProcessingResult | null>((resolve) => {
        deliver = resolve;
        process.request({
          twoTheta: p.twoTheta,
          intensity: p.intensity,
          settings: processing,
          radiation,
        });
      });
      if (running.current !== job) return;
      let state = peaksFor(latest.current, p.id);
      if (cleaned && !state.detected) {
        const found = await peaks.detect(cleaned.twoTheta, cleaned.intensity, state.detection);
        if (running.current !== job) return;
        if (found)
          state = {
            ...state,
            detected: true,
            guesses: found.map((f) => ({ center: f.center, width: f.width })),
          };
      }
      const fit =
        cleaned && state.guesses.length > 0
          ? await fitPattern(peaks, cleaned, state, processing, radiation, (text) =>
              setProgress(`${name}${text}`),
            )
          : null;
      if (running.current !== job) return;
      const regions = fit?.improved.regions ?? [];
      if (!fit || regions.every((r) => r.peaks.length === 0)) {
        failed.push(p.name);
        continue;
      }
      count += regions.reduce((sum, r) => sum + r.peaks.length, 0);
      if (!allRegionsFit(regions)) poor++;
      update({ peaks: { ...latest.current.peaks, [p.id]: fit.state } });
    }
    stop();
    setProgress(null);
    const fitted = patterns.length - failed.length;
    setOutcome({
      ok: failed.length === 0 && poor === 0,
      text: [
        fitted > 0 &&
          `${count} ${count === 1 ? 'peak' : 'peaks'} fitted automatically${patterns.length > 1 ? ` in ${fitted} ${fitted === 1 ? 'pattern' : 'patterns'}` : ''}. ${poor > 0 ? 'Some regions do not fit to within the noise, so look' : 'Look'} at the fit before you use the numbers.`,
        failed.length > 0 &&
          `No peaks could be fitted in ${failed.join(', ')}. Change the detection settings or add peaks by hand.`,
      ]
        .filter(Boolean)
        .join(' '),
    });
  };
  const cancel = () => {
    stop();
    setProgress(null);
  };

  if (status === 'ready' && !outcome && progress === null) return null;
  return (
    <div class={`message ${outcome?.ok ? 'is-info' : 'is-warning'}`}>
      <p role="status">
        {progress ??
          outcome?.text ??
          (status === 'none'
            ? `${pattern.name} has no fitted peaks yet, and this step needs them.`
            : `The peak fit of ${pattern.name} is out of date: the cleaning, the peaks or the fit settings changed after it. The numbers here still come from the old fit.`)}
      </p>
      <div class="export-actions">
        {progress !== null ? (
          <button type="button" class="btn" onClick={cancel}>
            Cancel
          </button>
        ) : (
          <>
            {status !== 'ready' && !outcome && (
              <button type="button" class="btn btn-primary" onClick={() => void run([pattern])}>
                {status === 'none' ? 'Fit the peaks now' : 'Fit again now'}
              </button>
            )}
            {status !== 'ready' && !outcome && waiting.length > 1 && (
              <button type="button" class="btn" onClick={() => void run(waiting)}>
                Fit all {waiting.length} patterns
              </button>
            )}
            <GoTo to="fit" />
          </>
        )}
      </div>
    </div>
  );
}
