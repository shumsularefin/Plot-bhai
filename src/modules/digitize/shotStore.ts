import { createPersistedStore, type PersistedStore } from '../../ui/persist/persistedStore';
import { initialWizardState, type WizardState } from '../../ui/wizard/types';
import { workOf } from '../../ui/workInProgress';
import { initialShotData, SHOT_STATE_VERSION, type ShotData } from './data';

/** Keys of the saved reader state for each tool the curve can go to. */
export const SHOT_KEYS = {
  // The key of the earlier "XRD from a screenshot" tool, so saved work is kept.
  xrd: 'xrd-screenshot-session',
  ftir: 'ftir-image-session',
  uvvis: 'uvvis-image-session',
  thermal: 'thermal-image-session',
} as const;

/** One saved reader per tool, so a half-traced FTIR figure does not replace an XRD one. */
const stores = new Map<string, PersistedStore<WizardState<ShotData>>>();

export function storeFor(key: string): PersistedStore<WizardState<ShotData>> {
  let store = stores.get(key);
  if (!store) {
    store = createPersistedStore({
      key,
      version: SHOT_STATE_VERSION,
      initial: initialWizardState(initialShotData),
      describe: workOf(({ image }) => [image?.name]),
    });
    stores.set(key, store);
  }
  return store;
}
