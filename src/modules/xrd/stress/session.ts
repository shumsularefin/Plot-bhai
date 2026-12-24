import { createSessionCodec } from '../../../ui/persist/sessionFile';
import { STRESS_STATE_VERSION, type StressData } from './data';

/** Saves and reads a residual stress analysis as a versioned JSON file. */
export const stressSession = createSessionCodec<StressData>({
  kind: 'xrd-stress-session',
  label: 'XRD residual stress analysis',
  version: STRESS_STATE_VERSION,
  migrate: () => undefined,
  check: (data) => {
    if (!Array.isArray(data.tilts) || data.tilts.length === 0)
      return 'The session file is incomplete or damaged: no tilts found.';
    return data.tilts.every(
      ({ pattern: p }) =>
        p === null ||
        (p.twoTheta instanceof Float64Array &&
          p.intensity instanceof Float64Array &&
          p.twoTheta.length === p.intensity.length),
    )
      ? null
      : 'The session file is damaged: the pattern columns are missing or uneven.';
  },
});
