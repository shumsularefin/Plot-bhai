import { StepButton } from '../../../ui/wizard/StepButton';
import { filmStore } from './filmStore';
import { filmSteps } from './steps';

/** A button that opens another step of the thin film wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={filmStore} steps={filmSteps} to={to} />
);
