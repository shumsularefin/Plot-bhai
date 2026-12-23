import { describe, expect, it } from 'vitest';
import { dataBarHeight } from '../src/core/particles/dataBar';

/** A noisy picture with bright discs, and optionally a data bar with writing below it. */
function micrograph(bar: { height: number; level: number; frame?: boolean } | null, dark = 40) {
  const [width, height] = [400, 300];
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const disc = Math.hypot((x % 80) - 40, (y % 80) - 40) < 20;
      data[y * width + x] = (disc ? 180 : dark) + Math.round(24 * (random() - 0.5));
    }
  if (bar)
    for (let y = height - bar.height; y < height; y++)
      for (let x = 0; x < width; x++) {
        const text = y > height - bar.height + 8 && y < height - 8 && x % 9 < 3;
        const line = bar.frame && y < height - bar.height + 2;
        data[y * width + x] = text || line ? 255 : bar.level;
      }
  return { data, width, height };
}

describe('data bar', () => {
  it('finds a black or grey bar with writing, to the row', () => {
    expect(dataBarHeight(micrograph({ height: 30, level: 0 }))).toBe(30);
    expect(dataBarHeight(micrograph({ height: 45, level: 128 }))).toBe(45);
    expect(dataBarHeight(micrograph({ height: 30, level: 0, frame: true }))).toBe(30);
    const framed = micrograph({ height: 30, level: 0, frame: true });
    framed.data[270 * 400] = 90; // The line starts one pixel in, as in Zeiss images.
    expect(dataBarHeight(framed)).toBe(30);
  });

  it('finds none in a picture without a bar', () => {
    expect(dataBarHeight(micrograph(null))).toBe(0);
    expect(dataBarHeight(micrograph(null, 12))).toBe(0);
  });

  it('does not take an even background for a bar', () => {
    const { width, height, data } = micrograph(null);
    const flat = data.map((v) => (v > 100 ? 180 : 0));
    expect(dataBarHeight({ width, height, data: flat })).toBe(0);
    expect(dataBarHeight({ width, height, data: new Uint8Array(width * height) })).toBe(0);
  });
});
