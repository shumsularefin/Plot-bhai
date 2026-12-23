import { Wizard } from '../../../ui/wizard/Wizard';
import { concentrationStore } from './concentrationStore';
import { concentrationSteps } from './steps';

export default function ConcentrationTool() {
  return (
    <Wizard
      title="Concentration and kinetics"
      steps={concentrationSteps}
      store={concentrationStore}
    />
  );
}
