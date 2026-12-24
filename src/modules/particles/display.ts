import type { LevelImage } from '../../core/microscopy/levels';
import type { DecodedImage } from './decode';
import { grayOf } from './grayImage';

/** How grey levels are turned into brightness on screen. Only what is drawn changes. */
export type ImageDisplay = 'normal' | 'brighter' | 'logarithmic';

type Drawable = Pick<DecodedImage, 'source' | 'width' | 'height' | 'workScale'> & {
  levels?: LevelImage | null;
};

/**
 * Brightness 0 to 1 of a grey level. Normal is linear and white at 255. Brighter is the square
 * root of that. Logarithmic runs from black at 0 to white at the brightest level, which is above
 * 255 in an image deeper than 8 bits; its unit is one level, or a quarter of the median level
 * when most of the pattern lies under four levels, so that faint detail is not left black.
 */
export function brightnessOf(
  mode: Exclude<ImageDisplay, 'normal'>,
  levels: ArrayLike<number>,
): (level: number) => number {
  if (mode === 'brighter') return (v) => Math.sqrt(Math.max(0, v) / 255);
  const n = Math.min(200_000, levels.length);
  const sample = Float32Array.from(
    { length: n },
    (_, i) => levels[Math.floor((i * levels.length) / n)] as number,
  ).sort();
  const top = Math.max(255, sample[Math.floor(0.9999 * (n - 1))] ?? 255);
  const median = sample[n >> 1] ?? 0;
  const unit = median > 0 ? Math.min(1, median / 4) : 1;
  const whole = Math.log(1 + top / unit);
  return (v) => Math.log(1 + Math.max(0, v) / unit) / whole;
}

const drawn = new WeakMap<object, { mode: ImageDisplay; canvas: HTMLCanvasElement }>();

/** What to draw for an image in a display mode; the image itself is never changed. */
export function displaySource(image: Drawable, mode: ImageDisplay): CanvasImageSource {
  if (mode === 'normal') return image.source;
  const kept = drawn.get(image);
  if (kept?.mode === mode) return kept.canvas;
  let levels = image.levels;
  if (!levels) {
    const { gray, width, height } = grayOf(image as DecodedImage);
    levels = { data: Float32Array.from(gray), width, height };
  }
  const { data, width, height } = levels;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return image.source;
  const pixels = ctx.createImageData(width, height);
  const brightness = brightnessOf(mode, data);
  for (let i = 0; i < data.length; i++) {
    const v = 255 * brightness(data[i] as number);
    pixels.data[4 * i] = v;
    pixels.data[4 * i + 1] = v;
    pixels.data[4 * i + 2] = v;
    pixels.data[4 * i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  drawn.set(image, { mode, canvas });
  return canvas;
}
