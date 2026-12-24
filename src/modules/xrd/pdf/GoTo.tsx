import { StepButton } from '../../../ui/wizard/StepButton';
import { pdfStore } from './pdfStore';
import { pdfSteps } from './steps';

/** A button that opens another step of the pair distribution wizard. */
export const GoTo = ({ to }: { to: string }) => (
  <StepButton store={pdfStore} steps={pdfSteps} to={to} />
);
