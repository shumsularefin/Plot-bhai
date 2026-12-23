import { useMemo } from 'preact/hooks';
import { Wizard } from '../../ui/wizard/Wizard';
import '../../ui/plot/plot.css';
import '../xrd/xrd.css';
import './shot.css';
import { storeFor } from './shotStore';
import { digitizeSteps } from './steps';
import { TargetProvider, type DigitizeTarget } from './target';

/** The graph-image reader, opened from a tool's upload step; the curve goes back to that tool. */
export function DigitizeTool({ target }: { target: DigitizeTarget }) {
  const steps = useMemo(() => digitizeSteps(target), [target]);
  return (
    <TargetProvider value={target}>
      <Wizard
        back={{ href: target.route, label: `Back to ${target.tool} analysis` }}
        title={`${target.tool}: data from a graph image`}
        steps={steps}
        store={storeFor(target.storeKey)}
      />
    </TargetProvider>
  );
}
