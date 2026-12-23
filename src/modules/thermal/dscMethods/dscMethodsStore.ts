import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { DSC_METHODS_STATE_VERSION, initialDscMethodsData } from './data';

/** The saved DSC methods analysis. */
export const dscMethodsStore = createPersistedStore({
  key: 'dsc-methods-session',
  version: DSC_METHODS_STATE_VERSION,
  initial: initialWizardState(initialDscMethodsData),
  migrate: () => undefined,
});
