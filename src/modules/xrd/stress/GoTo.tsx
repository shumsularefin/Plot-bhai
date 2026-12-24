import { StepButton } from '../../../ui/wizard/StepButton';
import { stressSteps } from './steps';
import { stressStore } from './stressStore';

/** A button that opens another step of the residual stress wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={stressStore} steps={stressSteps} to={to} />
);
