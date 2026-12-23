import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { workOf } from '../../../ui/workInProgress';
import { DSC_METHODS_STATE_VERSION, initialDscMethodsData } from './data';

/** The saved heat capacity, purity and oxidation analysis. */
export const dscMethodsStore = createPersistedStore({
  key: 'dsc-methods-session',
  version: DSC_METHODS_STATE_VERSION,
  initial: initialWizardState(initialDscMethodsData),
  migrate: () => undefined,
  describe: workOf(({ files }) => Object.values(files).map((f) => f.name)),
});
