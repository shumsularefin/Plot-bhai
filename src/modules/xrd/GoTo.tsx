import { StepButton } from '../../ui/wizard/StepButton';
import { xrdSteps } from './steps';
import { xrdStore } from './xrdStore';

/** A button that opens another step of the XRD wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={xrdStore} steps={xrdSteps} to={to} />
);
