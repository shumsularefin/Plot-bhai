import type { ReferencePhase } from '../../core/xrd/reference/types';
import type { StepContext } from '../../ui/wizard/types';
import { CifLoader } from '../xrd/MaterialStep';
import { PhaseSearch } from '../xrd/PhaseSearch';
import type { SaedData } from './data';

type Context = Pick<StepContext<SaedData>, 'data' | 'update'>;

/** Changes to the list of candidate phases, shared by the ring and the spot analysis. */
export function phaseEdits(data: SaedData, update: Context['update']) {
  return {
    addPhases: (phases: ReferencePhase[]) => {
      const ids = new Set(phases.map((p) => p.id));
      update({
        phases: [...data.phases.filter((p) => !ids.has(p.id)), ...phases],
        shown: [...data.shown.filter((id) => !ids.has(id)), ...ids],
      });
    },
    removePhase: (id: string) =>
      update({
        phases: data.phases.filter((p) => p.id !== id),
        shown: data.shown.filter((s) => s !== id),
      }),
    toggle: (id: string, on: boolean) =>
      update({ shown: on ? [...data.shown, id] : data.shown.filter((s) => s !== id) }),
  };
}

/** Adds candidate phases: a search of the Crystallography Open Database, or CIF files. */
export function PhasePicker({ data, update }: Context) {
  const { addPhases } = phaseEdits(data, update);
  const loadedCod = new Set(data.phases.flatMap((p) => (p.codId === null ? [] : [p.codId])));
  return (
    <>
      <PhaseSearch onLoaded={addPhases} loadedIds={loadedCod} renderLibraryPhase={() => null} />
      <CifLoader onLoaded={addPhases} />
    </>
  );
}
