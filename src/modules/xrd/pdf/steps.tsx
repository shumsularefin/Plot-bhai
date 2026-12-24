import type { WizardStep } from '../../../ui/wizard/types';
import { reduceProblem, uploadProblem } from './analysis';
import type { PdfData } from './data';
import { PdfFitStep } from './FitStep';
import { PdfReduceStep } from './ReduceStep';
import { PdfResultsStep } from './ResultsStep';
import { PdfUploadStep } from './UploadStep';
import '../shared/wizards.css';

/** The pair distribution wizard. */
export const pdfSteps: readonly WizardStep<PdfData>[] = [
  {
    id: 'upload',
    title: 'Total scattering data',
    tab: 'Data',
    summary: 'Pattern, empty container and composition',
    guide: [
      'Load a pattern measured to a high angle, or press Try with example data.',
      'Load the empty container too when you measured one, and give the composition.',
      'Then press Next.',
    ],
    render: (context) => <PdfUploadStep {...context} />,
    validate: uploadProblem,
  },
  {
    id: 'reduce',
    title: 'From pattern to G(r)',
    tab: 'G(r)',
    summary: 'Range, corrections and the transform',
    guide: [
      'Look at F(Q): it should swing around zero up to the end.',
      'If its end is only noise, lower Qmax.',
      'Then press Next.',
    ],
    render: (context) => <PdfReduceStep {...context} />,
    validate: reduceProblem,
  },
  {
    id: 'fit',
    title: 'Compare with a structure (optional)',
    tab: 'Structure',
    summary: 'Fit a CIF structure to G(r)',
    guide: [
      'Load the CIF file of the expected structure and press Fit the structure.',
      'Skip this step when you only want the distances.',
    ],
    render: (context) => <PdfFitStep {...context} />,
  },
  {
    id: 'results',
    title: 'Results and export',
    tab: 'Results',
    summary: 'Distances, fit, CSV, methods text',
    guide: ['Read the distances and the notes.', 'Download the data and copy the methods text.'],
    render: (context) => <PdfResultsStep {...context} />,
  },
];
