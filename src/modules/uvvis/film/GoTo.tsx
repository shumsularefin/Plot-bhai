import { StepButton } from '../../../ui/wizard/StepButton';
import { filmSteps } from './steps';
import { filmStore } from './filmStore';

/** A button that opens another step of the plasmon and thin-film wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={filmStore} steps={filmSteps} to={to} />
);
