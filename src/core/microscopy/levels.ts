/*
 * Recorded counts as grey levels, without losing the depth of the detector.
 *
 * Cameras record 12 to 32 bits per pixel; a screen shows 8. Counts are mapped linearly so that
 * the 0.1 % and 99.8 % quantiles land on 0 and 255: a few hot pixels or a saturated direct beam
 * then do not push everything else to black. The mapped levels are kept as decimal numbers and
 * are not cut off at 255, so an analysis that reads them loses nothing; only what is drawn on
 * screen is clipped.
 */

export interface LevelImage {
  width: number;
  height: number;
  data: Float32Array;
}

const LOW = 0.001;
const HIGH = 0.998;
/** The quantiles come from at most this many pixels, spread evenly over the image. */
const SAMPLE = 200_000;

/** The counts that are drawn black and white. */
export function displayRange(data: ArrayLike<number>): { low: number; high: number } {
  const n = Math.min(SAMPLE, data.length);
  const stride = data.length / n;
  const values = new Float32Array(n);
  let kept = 0;
  for (let i = 0; i < n; i++) {
    const v = data[Math.floor(i * stride)] as number;
    if (Number.isFinite(v)) values[kept++] = v;
  }
  const sorted = values.subarray(0, kept).sort();
  const at = (q: number) => sorted[Math.min(kept - 1, Math.floor(q * kept))] ?? 0;
  const [low, high] = [at(LOW), at(HIGH)];
  if (high > low) return { low, high };
  const [first, last] = [at(0), at(1)];
  return { low: first, high: last > first ? last : first + 1 };
}

/** Counts mapped to levels, 0 to 255 between the display limits and beyond them outside. */
export function toLevels(data: ArrayLike<number>, width: number, height: number): LevelImage {
  const { low, high } = displayRange(data);
  const k = 255 / (high - low);
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) {
    const v = (data[i] as number) - low;
    out[i] = Number.isFinite(v) ? v * k : 0;
  }
  return { width, height, data: out };
}

/** The image reduced to a new size, every new pixel the mean of the area it covers. */
export function reduceImage(img: LevelImage, width: number, height: number): LevelImage {
  if (width >= img.width && height >= img.height) return img;
  const spans = (from: number, to: number) =>
    Array.from({ length: to }, (_, i) => {
      const start = (i * from) / to;
      const end = ((i + 1) * from) / to;
      const first = Math.floor(start);
      const last = Math.min(from - 1, Math.ceil(end) - 1);
      const weights: number[] = [];
      for (let k = first; k <= last; k++)
        weights.push((Math.min(end, k + 1) - Math.max(start, k)) / (end - start));
      return { first, weights };
    });
  const across = spans(img.width, width);
  const down = spans(img.height, height);
  // Rows first, then columns.
  const rows = new Float32Array(width * img.height);
  for (let y = 0; y < img.height; y++)
    across.forEach(({ first, weights }, x) => {
      let sum = 0;
      weights.forEach((w, k) => (sum += w * (img.data[y * img.width + first + k] as number)));
      rows[y * width + x] = sum;
    });
  const out = new Float32Array(width * height);
  down.forEach(({ first, weights }, y) => {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = 0; k < weights.length; k++)
        sum += (weights[k] as number) * (rows[(first + k) * width + x] as number);
      out[y * width + x] = sum;
    }
  });
  return { width, height, data: out };
}

/** Levels as opaque grey RGBA pixels for a canvas, clipped to 0…255. */
export function levelsToRgba(img: LevelImage): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(img.data.length * 4);
  for (let i = 0; i < img.data.length; i++) {
    const v = img.data[i] as number;
    out[4 * i] = v;
    out[4 * i + 1] = v;
    out[4 * i + 2] = v;
    out[4 * i + 3] = 255;
  }
  return out;
}

/**
 * Removes single hot pixels, which X-rays and cosmic rays leave in camera images and which would
 * pass for sharp peaks. A pixel is replaced by the median of its eight neighbours when it is more
 * than `least` levels brighter than all but one of them (so that a pair is caught too) and that step
 * is more than five times the spread of the neighbours. A diffraction spot covers several pixels
 * and falls off smoothly, so its top is not changed.
 */
export function removeHotPixels(img: LevelImage, least = 20): LevelImage {
  const { width, height, data } = img;
  const out = data.slice();
  const around = new Float32Array(8);
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const v = data[i] as number;
      // Cheap test first: brighter than the neighbours on at least one side of each axis.
      if (
        v - least <= Math.min(data[i - 1] as number, data[i + 1] as number) ||
        v - least <= Math.min(data[i - width] as number, data[i + width] as number)
      )
        continue;
      let k = 0;
      for (let dy = -width; dy <= width; dy += width)
        for (let dx = -1; dx <= 1; dx++) if (dx || dy) around[k++] = data[i + dy + dx] as number;
      around.sort();
      const second = around[6] as number;
      const median = ((around[3] as number) + (around[4] as number)) / 2;
      if (v - second > least && v - second > 5 * (second - (around[0] as number))) out[i] = median;
    }
  return { width, height, data: out };
}
