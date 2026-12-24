import type { WizardStep } from '../../../ui/wizard/types';
import { constantsOf, fitTilts, tiltsProblem } from './analysis';
import { ConstantsStep } from './ConstantsStep';
import type { StressData } from './data';
import { PeakStep } from './PeakStep';
import { StressResultsStep } from './ResultsStep';
import { TiltsStep } from './TiltsStep';
import '../shared/wizards.css';

/** The residual stress wizard. */
export const stressSteps: readonly WizardStep<StressData>[] = [
  {
    id: 'tilts',
    title: 'Patterns at each tilt',
    tab: 'Tilts',
    summary: 'One reflection, several ψ',
    guide: [
      'Load the scans of one reflection at several tilts, or press Try with example data.',
      'Check the tilt ψ of each scan and the radiation.',
      'Then press Next.',
    ],
    render: (context) => <TiltsStep {...context} />,
    validate: tiltsProblem,
  },
  {
    id: 'peak',
    title: 'Peak positions',
    tab: 'Peak',
    summary: 'Fit the line at each tilt',
    guide: [
      'Set the 2θ range around the one line.',
      'Look at the fit for a few tilts.',
      'Then press Next.',
    ],
    render: (context) => <PeakStep {...context} />,
    validate: (data) => {
      const found = fitTilts(data.tilts, data).filter((r) => r.problem === null).length;
      return found >= 3
        ? null
        : `Only ${found} of the tilts have a peak position, and at least 3 are needed. Check the range.`;
    },
  },
  {
    id: 'constants',
    title: 'Elastic constants',
    tab: 'Elasticity',
    summary: 'S₁ and ½S₂ of the reflection',
    guide: ['Give h k l and choose the material, or type S₁ and ½S₂.', 'Then press Next.'],
    render: (context) => <ConstantsStep {...context} />,
    validate: (data) =>
      constantsOf(data) ? null : 'Give the reflection and possible elastic constants first.',
  },
  {
    id: 'results',
    title: 'Results and export',
    tab: 'Results',
    summary: 'Stress, plot, CSV, methods text',
    guide: ['Read the stress and check the line.', 'Download the CSV and copy the methods text.'],
    render: (context) => <StressResultsStep {...context} />,
  },
];
