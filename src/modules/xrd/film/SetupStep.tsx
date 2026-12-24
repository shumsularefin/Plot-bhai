import type { StepContext } from '../../../ui/wizard/types';
import type { FilmData } from './data';
import { EpitaxySetup } from './EpitaxySetup';
import { RockingSetup } from './RockingSetup';
import { XrrSetup } from './XrrSetup';

/** Film wizard step 2: the settings of the chosen measurement. */
export function FilmSetupStep(context: StepContext<FilmData>) {
  const { method } = context.data;
  return (
    <div class="clean-step">
      {method === 'xrr' ? (
        <XrrSetup {...context} />
      ) : method === 'rocking' ? (
        <RockingSetup {...context} />
      ) : (
        <EpitaxySetup {...context} />
      )}
    </div>
  );
}
