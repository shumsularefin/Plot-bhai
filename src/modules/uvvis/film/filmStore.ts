import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { workOf } from '../../../ui/workInProgress';
import { FILM_STATE_VERSION, initialFilmData } from './data';

/** The saved plasmon band and thin film analysis. */
export const filmStore = createPersistedStore({
  key: 'uvvis-film-session',
  version: FILM_STATE_VERSION,
  initial: initialWizardState(initialFilmData),
  migrate: () => undefined,
  describe: workOf(({ spectrum }) => [spectrum?.name]),
});
