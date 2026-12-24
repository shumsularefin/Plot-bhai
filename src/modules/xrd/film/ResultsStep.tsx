import { SessionSection } from '../../../ui/SessionSection';
import { stepIndex } from '../../../ui/wizard/StepButton';
import type { StepContext } from '../../../ui/wizard/types';
import type { FilmData } from './data';
import { EpitaxyResults } from './EpitaxyResults';
import { RockingResults } from './RockingResults';
import { filmSession } from './session';
import { filmSteps } from './steps';
import { XrrResults } from './XrrResults';

/** Film wizard step 3: the result of the chosen measurement and the exports. */
export function FilmResultsStep(context: StepContext<FilmData>) {
  const { method } = context.data;
  return (
    <div class="results-step">
      {method === 'xrr' ? (
        <XrrResults {...context} />
      ) : method === 'rocking' ? (
        <RockingResults {...context} />
      ) : (
        <EpitaxyResults {...context} />
      )}
      <SessionSection
        codec={filmSession}
        data={context.data}
        update={context.update}
        step={stepIndex(filmSteps, 'results')}
        stem={`thin-film-${method}`}
      />
    </div>
  );
}
