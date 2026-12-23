import { StepButton } from '../../../ui/wizard/StepButton';
import { dscSteps } from './steps';
import { dscStore } from './dscStore';

/** A button that opens another step of the DSC wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={dscStore} steps={dscSteps} to={to} />
);
