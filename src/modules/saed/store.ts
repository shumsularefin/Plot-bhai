import { createPersistedStore } from '../../ui/persist/persistedStore';
import { initialWizardState } from '../../ui/wizard/types';
import { imageStore } from '../particles/imageStore';
import { initialSaedData, migrateSaedData, SAED_STATE_VERSION } from './data';

/** The saved SAED analysis. */
export const saedStore = createPersistedStore({
  key: 'saed-session',
  version: SAED_STATE_VERSION,
  initial: initialWizardState(initialSaedData),
  migrate: migrateSaedData,
});

/** The pattern image itself, stored once beside the state. */
export const saedImages = imageStore('saed-image');
