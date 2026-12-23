import { StepButton } from '../../ui/wizard/StepButton';
import { saedSteps } from './steps';
import { saedStore } from './store';

/** A button that opens another step of the SAED wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={saedStore} steps={saedSteps} to={to} />
);
