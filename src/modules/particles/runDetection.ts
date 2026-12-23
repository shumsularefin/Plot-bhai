import type { DetectSettings } from '../../core/particles/detect/pipeline';
import type { Rect } from '../../core/particles/geometry';
import type { DetectState } from './data';
import type { DetectClient } from './detectClient';
import type { grayOf } from './grayImage';

/** Identifies what a detection was made with, to tell when it is out of date. */
export const detectionKey = (settings: DetectSettings, area: Rect | null): string =>
  JSON.stringify({ settings, area });

/**
 * Detects the particles of the image and returns the change to the detection state: the outlines
 * found, unedited, with the settings and the area they belong to. Null when cancelled.
 */
export async function runDetection(
  client: DetectClient,
  { gray, width, height }: ReturnType<typeof grayOf>,
  settings: DetectSettings,
  area: Rect | null,
): Promise<Partial<DetectState> | 'error' | null> {
  const result = await client.detect({ gray, width, height, settings, area });
  if (result === null || result === 'error') return result;
  return {
    particles: result.particles.map((runs, i) => ({ id: i + 1, runs, source: 'auto' as const })),
    nextParticleId: result.particles.length + 1,
    settings,
    detectedWith: detectionKey(settings, area),
    edited: false,
    thresholdUsed: Number.isFinite(result.threshold) ? result.threshold : null,
    fellBack: result.fellBack,
    diameterUsed: result.diameter,
  };
}
