import { describe, expect, it } from 'vitest';
import { bandArea } from '../src/core/ftir/bands';
import { bandRatio, conversion, measureBand } from '../src/core/ftir/bandIndex';
import { seededNoise } from '../src/core/uvvis/synthetic';

const x = Float64Array.from({ length: 601 }, (_, i) => 1300 + i);
const gauss = (v: number, h: number, c: number, w: number) =>
  h * Math.exp(-4 * Math.LN2 * ((v - c) / w) ** 2);
const clean = x.map((v) => 0.1 + gauss(v, 0.5, 1720.4, 25) + gauss(v, 0.3, 1460, 20));

describe('band measures with uncertainty', () => {
  it('gives the area of bandArea above the line, and of a Gaussian above zero', () => {
    const m = measureBand(
      x,
      clean,
      x.map(() => 0),
      1650.3,
      1800.7,
      'area',
      'ends',
    );
    expect(m?.value).toBeCloseTo(bandArea(x, clean, 1650.3, 1800.7)?.area as number, 10);
    const zero = measureBand(
      x,
      clean,
      x.map(() => 0),
      1650,
      1800,
      'area',
      'zero',
    );
    // Gaussian area h·w·√(π/(4 ln 2)) plus the level 0.1 over 150 cm⁻¹.
    expect(zero?.value).toBeCloseTo(0.5 * 25 * Math.sqrt(Math.PI / (4 * Math.LN2)) + 15, 4);
  });

  it.each([
    ['area', 'ends'],
    ['area', 'zero'],
    ['height', 'ends'],
  ] as const)('predicts the scatter of the %s above %s over repeated noise', (what, base) => {
    const sd = 0.004;
    const values: number[] = [];
    // A plateau keeps the highest point from being chosen among noisy neighbours.
    const y = what === 'height' ? x.map((v) => (v === 1720 ? 0.9 : 0.1)) : clean;
    for (let seed = 1; seed <= 400; seed++) {
      const noise = seededNoise(seed, sd);
      const a = y.map((v) => v + noise());
      values.push(measureBand(x, a, x, 1650.5, 1800, what, base)?.value as number);
    }
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    const scatter = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / 399);
    const said = measureBand(
      x,
      y,
      x.map(() => sd),
      1650.5,
      1800,
      what,
      base,
    )?.sigma as number;
    expect(said / scatter).toBeGreaterThan(0.88);
    expect(said / scatter).toBeLessThan(1.12);
  });

  it('refuses a range outside the data and a reference lost in noise', () => {
    const noise = x.map(() => 0.01);
    expect(measureBand(x, clean, noise, 1200, 1400, 'area', 'ends')).toBeNull();
    const none = { value: 0.02, sigma: 0.01, peakCm: 1500 };
    const band = { value: 1, sigma: 0.01, peakCm: 1700 };
    expect(bandRatio(band, none)).toBeNull();
    expect(bandRatio(none, band)?.detected).toBe(false);
  });

  it('turns ratios into a degree of conversion', () => {
    const r0 = { value: 1.25, sigma: 0.01, detected: true };
    const r = { value: 0.5, sigma: 0.01, detected: true };
    const c = conversion(r, r0);
    expect(c?.percent).toBeCloseTo(60, 10);
    expect(c?.sigma).toBeCloseTo((100 * Math.hypot(0.01, 0.4 * 0.01)) / 1.25, 10);
    expect(conversion(r0, r0)?.percent).toBe(0);
    expect(conversion(r, { ...r0, detected: false })).toBeNull();
  });
});
