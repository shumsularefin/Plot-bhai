import { StepButton } from '../../ui/wizard/StepButton';
import { uvvisSteps } from './steps';
import { uvvisStore } from './uvvisStore';

/** A button that opens another step of the UV-Vis wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={uvvisStore} steps={uvvisSteps} to={to} />
);
