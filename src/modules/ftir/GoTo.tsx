import { StepButton } from '../../ui/wizard/StepButton';
import { ftirSteps } from './steps';
import { ftirStore } from './ftirStore';

/** A button that opens another step of the FTIR wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={ftirStore} steps={ftirSteps} to={to} />
);
