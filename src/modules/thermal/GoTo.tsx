import { StepButton } from '../../ui/wizard/StepButton';
import { thermalSteps } from './steps';
import { tgaStore } from './tgaStore';

/** A button that opens another step of the TGA wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={tgaStore} steps={thermalSteps} to={to} />
);
