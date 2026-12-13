import { Wizard } from '../../ui/wizard/Wizard';
import '../../ui/plot/plot.css';
import '../xrd/xrd.css';
import '../particles/particles.css';
import './saed.css';
import { saedSteps } from './steps';
import { saedStore } from './store';

export default function SaedTool() {
  return <Wizard title="SAED ring patterns" steps={saedSteps} store={saedStore} />;
}
