import { Wizard } from '../../../ui/wizard/Wizard';
import { filmStore } from './filmStore';
import { filmSteps } from './steps';

export default function FilmTool() {
  return <Wizard title="Thin film XRD" steps={filmSteps} store={filmStore} />;
}
