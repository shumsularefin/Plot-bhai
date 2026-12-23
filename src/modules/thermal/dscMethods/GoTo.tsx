import { StepButton } from '../../../ui/wizard/StepButton';
import { dscMethodsSteps } from './steps';
import { dscMethodsStore } from './dscMethodsStore';

/** A button that opens another step of the DSC methods wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={dscMethodsStore} steps={dscMethodsSteps} to={to} />
);
