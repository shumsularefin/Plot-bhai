import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { CONCENTRATION_STATE_VERSION, initialConcentrationData } from './data';

/** The saved concentration analysis. */
export const concentrationStore = createPersistedStore({
  key: 'uvvis-concentration-session',
  version: CONCENTRATION_STATE_VERSION,
  initial: initialWizardState(initialConcentrationData),
  migrate: () => undefined,
});
