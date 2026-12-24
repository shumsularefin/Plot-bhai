import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { workOf } from '../../../ui/workInProgress';
import { initialStressData, STRESS_STATE_VERSION } from './data';

/** The saved residual stress analysis. */
export const stressStore = createPersistedStore({
  key: 'xrd-stress-session',
  version: STRESS_STATE_VERSION,
  initial: initialWizardState(initialStressData),
  migrate: () => undefined,
  describe: workOf(({ tilts }) => tilts.map((t) => t.name)),
});
