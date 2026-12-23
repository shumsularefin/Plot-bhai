import { StepButton } from '../../../ui/wizard/StepButton';
import { concentrationSteps } from './steps';
import { concentrationStore } from './concentrationStore';

/** A button that opens another step of the concentration wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={concentrationStore} steps={concentrationSteps} to={to} />
);
