import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { initialKineticsData, KINETICS_STATE_VERSION } from './data';

/** The saved kinetics analysis. */
export const kineticsStore = createPersistedStore({
  key: 'kinetics-session',
  version: KINETICS_STATE_VERSION,
  initial: initialWizardState(initialKineticsData),
  migrate: () => undefined,
});
