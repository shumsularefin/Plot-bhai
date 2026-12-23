import { fccLines, ringPattern } from '../../core/saed/synthetic';
import { placeSpots, spotPattern, zoneReflections } from '../../core/saed/syntheticSpots';
import { prepareZonePhase } from '../../core/saed/zoneAxis';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import { readCifText } from '../xrd/cifClient';
import { FACTORS } from './analysis';

/** Cell edge of gold, COD 9008463 (Å). */
export const EXAMPLE_GOLD_A = 4.07825;
/** Reciprocal pixel size of the example, 1/nm per pixel. */
export const EXAMPLE_PER_PIXEL = 0.04;

export const EXAMPLE_DESCRIPTION =
  'Synthetic ring pattern, not a real measurement: the kinematic rings of polycrystalline gold (a = 4.07825 Å, COD 9008463) for electrons, drawn at 0.04 1/nm per pixel with noise and a beam stop. Its calibration (pixel size 0.04 1/nm per pixel) has been filled in for you.';

const SIZE = 800;

/** Draws the example pattern and returns it as a PNG file. */
export async function makeExampleImage(): Promise<Blob> {
  const lines = fccLines(EXAMPLE_GOLD_A, 'Au', FACTORS, 0.75);
  const cx = 409.3;
  const cy = 393.8;
  const gray = ringPattern({
    width: SIZE,
    height: SIZE,
    cx,
    cy,
    gPerPixel: EXAMPLE_PER_PIXEL / 10,
    rings: lines.map((l) => ({ d: l.d, height: 1.4 * (l.intensity as number) })),
    sigma: 2.2,
    background: 420,
    backgroundRadius: 30,
    noise: 6,
    seed: 11,
  });
  // A beam stop: a dark rod from the edge to just past the centre.
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const along = (x + 0.5 - cx + (y + 0.5 - cy)) / Math.SQRT2;
      const across = (x + 0.5 - cx - (y + 0.5 - cy)) / Math.SQRT2;
      if (along > -18 && Math.abs(across) < (along < 0 ? 18 : 9)) gray[y * SIZE + x] = 12;
    }
  return grayPng(gray, SIZE);
}

/** A square image of 8-bit grey levels as a PNG file. */
async function grayPng(gray: Uint8Array, size: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A canvas is not available in this browser.');
  const pixels = ctx.createImageData(size, size);
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i] as number;
    pixels.data[4 * i] = v;
    pixels.data[4 * i + 1] = v;
    pixels.data[4 * i + 2] = v;
    pixels.data[4 * i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The example image could not be drawn.');
  return blob;
}

/** Reciprocal pixel size of the spot example, 1/nm per pixel. */
export const SPOT_EXAMPLE_PER_PIXEL = 0.027;

export const SPOT_EXAMPLE_DESCRIPTION =
  'Synthetic spot pattern, not a real measurement: silicon (COD 2104737) seen along its [0 1 1] zone axis, drawn at 0.027 1/nm per pixel with noise. The (200) spots are forbidden for silicon and are drawn faintly, as double diffraction shows them. Three spots that do not belong to the crystal were added on purpose. The calibration and the silicon structure have been filled in for you.';

const SPOT_SIZE = 900;

/** Position of the direct beam in the spot example. */
export const SPOT_EXAMPLE_CENTRE = { x: 456.3, y: 443.8 };

/** Grey levels of the spot example for the silicon phase. */
export function spotExampleGray(silicon: ReferencePhase): Uint8Array {
  const { x: cx, y: cy } = SPOT_EXAMPLE_CENTRE;
  const reflections = zoneReflections(prepareZonePhase(silicon, FACTORS), [0, 1, 1], 1.15, 0.3);
  return spotPattern({
    width: SPOT_SIZE,
    height: SPOT_SIZE,
    cx,
    cy,
    spots: [
      ...placeSpots(reflections, { cx, cy, gPerPixel: SPOT_EXAMPLE_PER_PIXEL / 10 }, 210),
      { x: 210, y: 372, height: 60 },
      { x: 623, y: 178, height: 45 },
      { x: 571, y: 742, height: 70 },
    ],
    sigma: 3.2,
    background: 150,
    backgroundRadius: 45,
    noise: 4,
    seed: 5,
  });
}

/** Draws the spot example; also returns the silicon structure, read from its CIF file. */
export async function makeSpotExample(): Promise<{ image: Blob; phase: ReferencePhase }> {
  const { default: cif } = await import('../../../scripts/cif-cache/2104737.cif?raw');
  const read = await readCifText(cif, 'COD 2104737.cif', 'cod-2104737');
  if (!read.ok) throw new Error(read.error);
  return { image: await grayPng(spotExampleGray(read.phase), SPOT_SIZE), phase: read.phase };
}
