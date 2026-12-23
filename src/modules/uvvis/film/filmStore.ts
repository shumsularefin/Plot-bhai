import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { FILM_STATE_VERSION, initialFilmData } from './data';

/** The saved plasmon and thin-film analysis. */
export const filmStore = createPersistedStore({
  key: 'uvvis-film-session',
  version: FILM_STATE_VERSION,
  initial: initialWizardState(initialFilmData),
  migrate: () => undefined,
});
