import { StepButton } from '../../../ui/wizard/StepButton';
import { kineticsSteps } from './steps';
import { kineticsStore } from './kineticsStore';

/** A button that opens another step of the kinetics wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={kineticsStore} steps={kineticsSteps} to={to} />
);
