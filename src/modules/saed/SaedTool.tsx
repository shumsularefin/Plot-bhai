import { useStore, type PersistedStore } from '../../ui/persist/persistedStore';
import { ToolModeContext } from '../../ui/wizard/ToolMode';
import type { WizardState } from '../../ui/wizard/types';
import { Wizard } from '../../ui/wizard/Wizard';
import '../../ui/plot/plot.css';
import '../xrd/xrd.css';
import '../particles/particles.css';
import './saed.css';
import type { SaedData, SaedMode } from './data';
import { spotSteps } from './spotSteps';
import { saedSteps } from './steps';
import { saedStore } from './store';

const MODES = [
  { id: 'rings', label: 'Rings (many crystals)' },
  { id: 'spots', label: 'Spots (single crystal)' },
] as const;

const setMode = (mode: SaedMode) =>
  saedStore.set((previous) => ({ ...previous, data: { ...previous.data, mode } }));

/** The same analysis, except that "Start over" stays with spots. */
const spotStore: PersistedStore<WizardState<SaedData>> = {
  ...saedStore,
  reset: () => {
    saedStore.reset();
    setMode('spots');
  },
};

/** Rings and spots are separate wizards on the same pattern, centre, calibration and phases. */
export default function SaedTool() {
  const { state } = useStore(saedStore);
  const mode = state.data.mode ?? 'rings';
  return (
    <ToolModeContext.Provider
      value={{
        label: 'Kind of pattern',
        value: mode,
        options: MODES,
        onChange: (id) => setMode(id as SaedMode),
      }}
    >
      {mode === 'spots' ? (
        <Wizard key="spots" title="SAED spot patterns" steps={spotSteps} store={spotStore} />
      ) : (
        <Wizard key="rings" title="SAED ring patterns" steps={saedSteps} store={saedStore} />
      )}
    </ToolModeContext.Provider>
  );
}
