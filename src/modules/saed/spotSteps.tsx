import type { WizardStep } from '../../ui/wizard/types';
import type { SaedData } from './data';
import { IndexStep } from './IndexStep';
import { SpotExportStep } from './SpotExportStep';
import { SpotsStep } from './SpotsStep';
import { saedSteps } from './steps';

/** A step of the ring analysis with other words around it. */
function shared(id: string, words: Pick<WizardStep<SaedData>, 'summary' | 'guide'>) {
  const step = saedSteps.find((s) => s.id === id);
  if (!step) throw new Error(`No step ${id}`);
  return { ...step, ...words };
}

/** The wizard for the spots of a single crystal: the same positions as the ring analysis. */
export const spotSteps: readonly WizardStep<SaedData>[] = [
  shared('upload', {
    summary: 'Load a spot pattern',
    guide: [
      'Drop an SAED pattern with spots on the box, or press Choose an image (DM, TIFF, PNG or JPEG).',
      'No pattern at hand? Press Try with example data.',
      'Then press Next.',
    ],
  }),
  shared('centre', {
    summary: 'Where the direct beam is',
    guide: [
      'The centre is found automatically when you arrive here (red cross).',
      'Most dashed yellow circles should lie on a spot. If they do not, click the direct beam yourself.',
      'It need not be exact: the next step refines the centre from the spots.',
    ],
  }),
  {
    id: 'spots',
    title: 'Spots',
    summary: 'Find the spots and their lattice',
    guide: [
      'Every circle marks a spot. Blue spots lie on one lattice, orange ones do not.',
      'Missed a spot? Choose "Add a spot" and click it. Wrong mark? Choose "Remove a spot" and click it.',
      'Too many or too few? Change "Find" under Spot detection.',
    ],
    render: (context) => <SpotsStep {...context} />,
  },
  shared('calibrate', {
    summary: 'From pixels to d-spacings',
    guide: [
      'A scale bar printed on the pattern is found automatically: type the number next to it (for example 20 for "20 1/nm").',
      'Otherwise choose what you know: the pixel size in 1/nm, the camera length, or a spot of known spacing.',
      'Nothing known? Choose "Not yet": the spots can be indexed without a calibration, but more answers may fit.',
    ],
  }),
  {
    id: 'index',
    title: 'Index the spots',
    tab: 'Index',
    summary: 'Zone axis and hkl of every spot',
    guide: [
      'Search for the phases your crystal might be, or load their CIF files.',
      'Read the best fit, and whether other solutions fit equally well.',
      'Compare the yellow squares (calculated) with the blue circles (measured) on the image.',
    ],
    render: (context) => <IndexStep {...context} />,
  },
  {
    id: 'export',
    title: 'Export',
    summary: 'Table, labelled image and methods text',
    guide: [
      'Download the table of spots and the pattern with its indices.',
      'Copy the methods text, and save the session to continue later.',
    ],
    render: (context) => <SpotExportStep {...context} />,
  },
];
