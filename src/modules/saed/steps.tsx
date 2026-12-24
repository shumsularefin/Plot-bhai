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
      'Drop an SAED pattern on the box, or press Choose an image (DM3, DM4, TIFF, PNG or JPEG).',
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
      'The centre is found automatically when you arrive here (red cross).',
      'Zoom in (Zoom in button, or Ctrl + scroll) and check that the blue circles lie on the rings on every side.',
      'If they do not, use the arrow buttons under the image to move the centre, or click the centre yourself.',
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
      'The blue numbered circles are the rings found. Check each one sits on a ring of the pattern.',
      'Wrong ring? Choose "Remove a ring" and click it. Missed ring? Choose "Add a ring" and click it.',
      'Slightly off? Choose "Select a ring", click it, and use Move in / Move out.',
      'Too many or too few? Change "Find" under Ring detection.',
    ],
    render: (context) => <RingsStep {...context} />,
  },
  {
    id: 'calibrate',
    title: 'Calibrate',
    summary: 'From pixels to d-spacings',
    guide: [
      'A scale bar printed on the pattern is found automatically: type the number next to it (for example 20 for "20 1/nm").',
      'Otherwise choose what you know: the pixel size in 1/nm, the camera length, or a ring of a standard.',
      'The rings on the image then show their d-spacings.',
    ],
    render: (context) => <CalibrateStep {...context} />,
  },
  {
    id: 'phases',
    title: 'Identify phases',
    tab: 'Phases',
    summary: 'Compare with crystal structures',
    guide: [
      'Search for the phases your sample might contain, by formula or elements (for example ZnO), and add them, or load a CIF file.',
      'Read how many rings each phase explains, and tick the ones to show.',
      'Compare the dashed rings of a phase with the pattern, and the lines under the plot with the peaks.',
      'If a phase fits much better with a small scale correction, a note offers to apply it.',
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
