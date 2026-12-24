import { createPersistedStore } from '../../../ui/persist/persistedStore';
import { initialWizardState } from '../../../ui/wizard/types';
import { workOf } from '../../../ui/workInProgress';
import { initialPdfData, PDF_STATE_VERSION } from './data';

/** The saved pair distribution analysis. */
export const pdfStore = createPersistedStore({
  key: 'xrd-pdf-session',
  version: PDF_STATE_VERSION,
  initial: initialWizardState(initialPdfData),
  migrate: () => undefined,
  describe: workOf(({ source, scan, gr }) => [source === 'gr' ? gr?.name : scan?.name]),
});
