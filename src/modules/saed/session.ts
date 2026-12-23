import { createSessionCodec } from '../../ui/persist/sessionFile';
import { migrateSaedData, SAED_STATE_VERSION, type SaedData } from './data';

/**
 * Saves and reads an SAED analysis as a versioned JSON file. As for particle size, the image is
 * not in the file; its name, size and SHA-256 are, so the same image can be loaded again.
 */
export const saedSession = createSessionCodec<SaedData>({
  kind: 'saed-session',
  label: 'SAED',
  version: SAED_STATE_VERSION,
  migrate: migrateSaedData,
  check: (data) =>
    !data.profile || !data.calibration || !Array.isArray(data.phases)
      ? 'The session file is incomplete or damaged: no profile settings, calibration or phases found.'
      : null,
});

export const SAED_SESSION_HINT =
  'The session file holds the centre, every setting, the rings or spots you added or removed, the calibration and the candidate phases, but not the image itself, which stays on your device. To continue, open the file and load the same image in the Upload step.';
