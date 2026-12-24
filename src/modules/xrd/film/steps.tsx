import type { WizardStep } from '../../../ui/wizard/types';
import { setupProblem, uploadProblem } from './analysis';
import type { FilmData } from './data';
import { FilmResultsStep } from './ResultsStep';
import { FilmSetupStep } from './SetupStep';
import { FilmUploadStep } from './UploadStep';
import '../shared/wizards.css';

/** The thin film wizard. */
export const filmSteps: readonly WizardStep<FilmData>[] = [
  {
    id: 'upload',
    title: 'Measurement and data',
    tab: 'Data',
    summary: 'Reflectivity, rocking curve or epitaxial strain',
    guide: [
      'Choose what you measured.',
      'Load the file, or press Try with example data.',
      'Then press Next.',
    ],
    render: (context) => <FilmUploadStep {...context} />,
    validate: uploadProblem,
  },
  {
    id: 'setup',
    title: 'Model and settings',
    tab: 'Model',
    summary: 'Layers and fit, or widths and positions',
    guide: [
      'Reflectivity: type the formula and density of each layer, then press Fit the layer model.',
      'Rocking curve: give the instrument width. Epitaxial film: type the peak positions.',
      'Then press Next.',
    ],
    render: (context) => <FilmSetupStep {...context} />,
    validate: setupProblem,
  },
  {
    id: 'results',
    title: 'Results and export',
    tab: 'Results',
    summary: 'Values, plot, CSV, methods text',
    guide: ['Read the result and the notes.', 'Download the CSV and copy the methods text.'],
    render: (context) => <FilmResultsStep {...context} />,
  },
];
