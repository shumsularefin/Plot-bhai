import { Wizard } from '../../../ui/wizard/Wizard';
import { filmStore } from './filmStore';
import { filmSteps } from './steps';

export default function FilmTool() {
  return <Wizard title="Plasmon band and thin film analysis" steps={filmSteps} store={filmStore} />;
}
