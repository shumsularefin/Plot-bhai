import { kineticsStore } from './kineticsStore';
import { Wizard } from '../../../ui/wizard/Wizard';
import { kineticsSteps } from './steps';

export default function KineticsTool() {
  return (
    <Wizard
      title="Activation energy from several heating rates"
      steps={kineticsSteps}
      store={kineticsStore}
    />
  );
}
