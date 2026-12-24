import { Wizard } from '../../../ui/wizard/Wizard';
import { stressSteps } from './steps';
import { stressStore } from './stressStore';

export default function StressTool() {
  return <Wizard title="Residual stress by XRD" steps={stressSteps} store={stressStore} />;
}
