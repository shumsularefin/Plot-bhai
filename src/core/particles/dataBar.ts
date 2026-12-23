/*
 * The data bar that SEM software prints below the picture: a strip across the full width in one
 * grey level (usually black) with the scale bar and settings written on it. Left in, it takes part in the
 * grey-level histogram and its text is counted as particles.
 *
 * From the bottom up, a row belongs to the bar while at least half of its pixels have the bar's grey
 * level, which is the commonest one of the lowest rows. A few rows of writing or a frame line across the
 * full width may interrupt it. It is accepted only when it takes up 2 to 25 % of the height and the rows
 * just above it hardly contain its level, so the dark background of a picture is not taken for a bar.
 */

import type { GrayImage } from '../saed/centre';

/** Camera noise and JPEG compression move the level of a printed bar by no more than this. */
const SAME = 4;
const ROW_SHARE = 0.5;
const ABOVE_SHARE = 0.25;

/** Rows of the data bar at the bottom of the image, or 0 when there is none. */
export function dataBarHeight({ data, width, height }: GrayImage): number {
  const limit = Math.floor(0.25 * height);
  const counts = new Int32Array(256);
  const lowest = Math.max(2, Math.round(0.01 * height));
  // The very last row can be a frame line.
  for (let y = height - 1 - lowest; y < height - 1; y++)
    for (let x = 0; x < width; x++) {
      const v = Math.max(0, Math.min(255, Math.round(data[y * width + x] as number)));
      counts[v] = (counts[v] as number) + 1;
    }
  const level = counts.indexOf(Math.max(...counts));
  const share = (y: number) => {
    let n = 0;
    for (let x = 0; x < width; x++)
      if (Math.abs((data[y * width + x] as number) - level) <= SAME) n++;
    return n / width;
  };
  const gap = Math.max(4, Math.round(0.008 * height));
  let top = height;
  for (let y = height - 1; y >= height - 1 - limit - gap && y >= 0 && top - y <= gap; y--)
    if (share(y) >= ROW_SHARE) top = y;
  const bar = height - top;
  if (bar < Math.max(8, 0.02 * height) || bar > limit) return 0;
  // Frame lines belong to the bar, so the picture is looked at a little above it.
  let above = 0;
  const rows = 2 * gap;
  for (let i = 1; i <= rows; i++) above += share(top - gap - i) / rows;
  if (above > ABOVE_SHARE) return 0;
  // Take in the frame: rows of one level each, whatever it is.
  const uniform = (y: number) => {
    const row = Float64Array.from(
      { length: width },
      (_, x) => data[y * width + x] as number,
    ).sort();
    const middle = row[width >> 1] as number;
    let n = 0;
    for (let x = 0; x < width; x++)
      if (Math.abs((data[y * width + x] as number) - middle) <= SAME) n++;
    return n >= 0.95 * width;
  };
  while (height - top < limit && uniform(top - 1)) top--;
  return height - top;
}
