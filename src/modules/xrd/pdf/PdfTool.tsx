import { Wizard } from '../../../ui/wizard/Wizard';
import { pdfStore } from './pdfStore';
import { pdfSteps } from './steps';

export default function PdfTool() {
  return <Wizard title="Pair distribution function" steps={pdfSteps} store={pdfStore} />;
}
