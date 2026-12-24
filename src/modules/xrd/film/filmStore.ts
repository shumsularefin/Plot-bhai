import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { workOf } from '../../../ui/workInProgress';
import { FILM_STATE_VERSION, initialFilmData } from './data';

/** The saved thin film analysis. */
export const filmStore = createPersistedStore({
  key: 'xrd-film-session',
  version: FILM_STATE_VERSION,
  initial: initialWizardState(initialFilmData),
  migrate: () => undefined,
  describe: workOf(({ method, xrr, rocking, epitaxy }) =>
    method === 'xrr'
      ? [xrr.scan?.name]
      : method === 'rocking'
        ? rocking.scans.map((s) => s.pattern.name)
        : [epitaxy.filmTwoTheta !== null ? 'Epitaxial film' : undefined],
  ),
});
