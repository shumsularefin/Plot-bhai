import { useEffect, useRef, useState } from 'preact/hooks';
import type { StepContext } from '../../ui/wizard/types';
import type { ParticleData } from './data';
import type { DecodedImage } from './decode';
import { DetectClient } from './detectClient';
import { grayOf, workingArea, workingSize } from './grayImage';
import { runDetection } from './runDetection';
import { GoTo } from './GoTo';

/**
 * Shown by the Distribution step when there are no particles yet: detects them here in one press,
 * with the settings of the Detect step, and offers that step to check or draw the outlines.
 */
export function DetectPrompt({
  data,
  update,
  image,
}: StepContext<ParticleData> & { image: DecodedImage | null }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const client = useRef(new DetectClient());
  useEffect(() => () => client.current.cancel(), []);
  const latest = useRef(data);
  latest.current = data;

  const run = async () => {
    if (!image) return;
    setBusy(true);
    setProblem(null);
    try {
      const area = workingArea(data.crop, workingSize(image).scale);
      const found = await runDetection(client.current, grayOf(image), data.detect.settings, area);
      if (found === null) return;
      if (found === 'error') setProblem('Detection failed. Try other settings.');
      else {
        if (found.particles?.length === 0)
          setProblem(
            'No particles were found with the present settings. Change them, or draw the particles by hand.',
          );
        update({ detect: { ...latest.current.detect, ...found } });
      }
    } catch {
      setProblem('The image could not be prepared for detection in this browser.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="message">
      <p role="status">
        {busy ? (
          'Detecting particles… large images can take several seconds.'
        ) : (
          <>
            <strong>Nothing to show yet.</strong>{' '}
            {problem ??
              (data.detect.particles.length > 0
                ? 'Every particle found is left out by the filters of the Detect step or by the choices above.'
                : 'No particles have been detected or measured, and the distribution needs them.')}
          </>
        )}
      </p>
      <div class="export-actions">
        {busy ? (
          <button
            type="button"
            class="btn"
            onClick={() => {
              client.current.cancel();
              setBusy(false);
            }}
          >
            Cancel
          </button>
        ) : (
          <>
            {image && data.detect.particles.length === 0 && !problem && (
              <button type="button" class="btn btn-primary" onClick={() => void run()}>
                Detect particles now
              </button>
            )}
            <GoTo to="detect" />
          </>
        )}
      </div>
    </div>
  );
}
