import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { workOf } from '../../../ui/workInProgress';
import { KINETICS_STATE_VERSION, initialKineticsData } from './data';

/** The saved kinetics analysis. */
export const kineticsStore = createPersistedStore({
  key: 'kinetics-session',
  version: KINETICS_STATE_VERSION,
  initial: initialWizardState(initialKineticsData),
  migrate: () => undefined,
  describe: workOf(({ runs }) => runs.map((r) => r.name)),
});
