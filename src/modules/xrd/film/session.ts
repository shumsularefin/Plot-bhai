import { createSessionCodec } from '../../../ui/persist/sessionFile';
import type { Pattern } from '../../../core/xrd/types';
import { FILM_STATE_VERSION, type FilmData } from './data';

const whole = (p: Pattern) =>
  p.twoTheta instanceof Float64Array &&
  p.intensity instanceof Float64Array &&
  p.twoTheta.length === p.intensity.length;

/** Saves and reads a thin film analysis as a versioned JSON file. */
export const filmSession = createSessionCodec<FilmData>({
  kind: 'xrd-film-session',
  label: 'XRD thin film analysis',
  version: FILM_STATE_VERSION,
  migrate: () => undefined,
  check: (data) => {
    if (!data.xrr || !Array.isArray(data.xrr.layers) || !data.rocking || !data.epitaxy)
      return 'The session file is incomplete or damaged.';
    const scans = [data.xrr.scan, ...data.rocking.scans.map((s) => s.pattern)];
    return scans.every((p) => p === null || whole(p))
      ? null
      : 'The session file is damaged: the curve columns are missing or uneven.';
  },
});
