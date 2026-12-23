import { StepButton } from '../../ui/wizard/StepButton';
import { particleSteps } from './steps';
import { particleStore } from './particleStore';

/** A button that opens another step of the particle size wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={particleStore} steps={particleSteps} to={to} />
);
