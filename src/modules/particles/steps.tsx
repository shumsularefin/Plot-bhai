import type { WizardStep } from '../../ui/wizard/types';
import type { ParticleData } from './data';
import { AdjustStep } from './AdjustStep';
import { DetectStep } from './DetectStep';
import { DistributionStep } from './DistributionStep';
import { ScaleStep } from './ScaleStep';
import { UploadStep } from './UploadStep';

/** The particle size wizard. */
export const particleSteps: readonly WizardStep<ParticleData>[] = [
  {
    id: 'upload',
    title: 'Upload',
    summary: 'Load SEM or TEM images',
    guide: [
      'Drop an SEM or TEM image on the box, or press Choose an image (DM3, DM4, TIFF, PNG or JPEG).',
      'No image at hand? Press Try with example data.',
      'Then press Next.',
    ],
    render: (context) => <UploadStep {...context} />,
    validate: (data) =>
      data.image === null
        ? 'Load an image to continue. "Try with example data" draws a synthetic one.'
        : null,
  },
  {
    id: 'scale',
    title: 'Crop and scale',
    tab: 'Scale',
    summary: 'Set the scale bar',
    guide: [
      'Crop away the info bar if the image has one.',
      'Choose Draw the scale bar and drag along the bar printed on the image.',
      'Type the length printed next to the bar, then press Next.',
    ],
    render: (context) => <ScaleStep {...context} />,
  },
  {
    id: 'adjust',
    title: 'Adjust the image',
    tab: 'Adjust',
    summary: 'Brightness, background, noise',
    guide: [
      'Say whether the particles are darker or lighter than the background.',
      'Press Auto under Brightness and contrast if the image looks flat.',
      'Tick Uneven background if one side is darker than the other, and pick a noise filter if the image is grainy.',
      'Nothing to fix? Just press Next: the defaults suit most images.',
    ],
    render: (context) => <AdjustStep {...context} />,
  },
  {
    id: 'detect',
    title: 'Find the particles',
    tab: 'Detect',
    summary: 'Detect or draw particles',
    guide: [
      'Choose Detect automatically, or Draw by hand to outline every particle yourself.',
      'Automatic: tick "darker than the background" for TEM images, then press Detect particles. If too much or too little is marked, try another method under part 2. For clumps, press "Separate the clumps" when it is offered.',
      'By hand: trace around each particle, or drag a circle or ellipse over it.',
      'Check every outline against the image, correct it with the tools beside the image, then press Next.',
    ],
    render: (context) => <DetectStep {...context} />,
  },
  {
    id: 'results',
    title: 'Distribution and export',
    tab: 'Distribution',
    summary: 'Histogram and statistics',
    guide: [
      'Choose which particles go into the distribution.',
      'Read the mean size and the histogram.',
      'Download the CSV files and the annotated image, and copy the methods text.',
    ],
    render: (context) => <DistributionStep {...context} />,
  },
];
