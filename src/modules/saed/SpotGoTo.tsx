import { StepButton } from '../../ui/wizard/StepButton';
import { spotSteps } from './spotSteps';
import { saedStore } from './store';

/** A button that opens another step of the wizard for spot patterns. */
export const SpotGoTo = ({ to }: { to: string }) => (
  <StepButton store={saedStore} steps={spotSteps} to={to} />
);
