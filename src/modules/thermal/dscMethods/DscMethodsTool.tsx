import { Wizard } from '../../../ui/wizard/Wizard';
import { dscMethodsStore } from './dscMethodsStore';
import { dscMethodsSteps } from './steps';

export default function DscMethodsTool() {
  return (
    <Wizard
      title="DSC heat capacity, purity and oxidation induction time"
      steps={dscMethodsSteps}
      store={dscMethodsStore}
    />
  );
}
