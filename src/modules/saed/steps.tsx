import type { WizardStep } from '../../ui/wizard/types';
import { CalibrateStep } from './CalibrateStep';
import { CentreStep } from './CentreStep';
import type { SaedData } from './data';
import { ExportStep } from './ExportStep';
import { PhasesStep } from './PhasesStep';
import { RingsStep } from './RingsStep';
import { UploadStep } from './UploadStep';

/** The SAED ring pattern wizard. */
export const saedSteps: readonly WizardStep<SaedData>[] = [
  {
    id: 'upload',
    title: 'Upload',
    summary: 'Load a ring pattern',
    guide: [
      'Drop an SAED pattern on the box, or press Choose an image (PNG, JPEG or TIFF).',
      'No pattern at hand? Press Try with example data.',
      'Then press Next.',
    ],
    render: (context) => <UploadStep {...context} />,
    validate: (data) =>
      data.image === null
        ? 'Load a pattern to continue. "Try with example data" draws a synthetic one.'
        : null,
  },
  {
    id: 'centre',
    title: 'Find the centre',
    tab: 'Centre',
    summary: 'Where the direct beam is',
    guide: [
      'The centre is found automatically when you arrive here.',
      'Check that the blue circles lie on the rings all the way round.',
      'If they do not, click the centre, or click three or more points on one ring and use the circle through them.',
    ],
    render: (context) => <CentreStep {...context} />,
    validate: (data) =>
      data.centre === null ? 'Set the centre of the pattern to continue.' : null,
  },
  {
    id: 'rings',
    title: 'Rings',
    summary: 'Radial profile and ring radii',
    guide: [
      'Each ring of the pattern is a peak of the radial profile.',
      'Check the rings found; remove false ones in the table, and click a missed peak on the plot to add it.',
      'Lower the smallest ring height to find weak rings.',
    ],
    render: (context) => <RingsStep {...context} />,
  },
  {
    id: 'calibrate',
    title: 'Calibrate',
    summary: 'From pixels to d-spacings',
    guide: [
      'Choose what you know: the pixel size in 1/nm, a scale bar, the camera length, or a ring of a standard.',
      'Fill in the values; the rings on the image then show their d-spacings.',
    ],
    render: (context) => <CalibrateStep {...context} />,
  },
  {
    id: 'phases',
    title: 'Identify phases',
    tab: 'Phases',
    summary: 'Compare with crystal structures',
    guide: [
      'Search for the phases your sample might contain, by formula or elements, and add them.',
      'Read how many rings each phase explains, and tick the ones to show.',
      'Compare the dashed rings of a phase with the pattern, and the lines under the plot with the peaks.',
    ],
    render: (context) => <PhasesStep {...context} />,
  },
  {
    id: 'export',
    title: 'Export',
    summary: 'Tables, figure and methods text',
    guide: [
      'Download the ring table, the radial profile and the labelled pattern.',
      'Export the figure under the plot, and copy the methods text.',
    ],
    render: (context) => <ExportStep {...context} />,
  },
];
