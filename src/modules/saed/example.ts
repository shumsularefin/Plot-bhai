import { fccLines, ringPattern } from '../../core/saed/synthetic';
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
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A canvas is not available in this browser.');
  const pixels = ctx.createImageData(SIZE, SIZE);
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
