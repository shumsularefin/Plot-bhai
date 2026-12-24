import { describe, expect, it } from 'vitest';
import { derivativeBands, derivativeNoise, secondDerivative } from '../src/core/ftir/bands';
import { shoulderSuggestions, DEFAULT_UVVIS_PEAKS } from '../src/core/uvvis/peaks';
import { seededNoise } from '../src/core/uvvis/synthetic';
import { localNoise } from '../src/core/xrd/peaks/noise';

const gauss = (v: number, c: number, w: number) => Math.exp(-4 * Math.LN2 * ((v - c) / w) ** 2);

/** Possible shoulders of a 400 to 4000 cm⁻¹ spectrum with a 15-point cubic window, as in Peaks. */
function shoulders(y: (v: number) => number, sd: number, seed: number) {
  const x = Float64Array.from({ length: 1801 }, (_, i) => 400 + 2 * i);
  const noise = seededNoise(seed, sd);
  const a = x.map((v) => y(v) + noise());
  const d2 = secondDerivative(x, a, 15, 3) as Float64Array;
  const limit = derivativeNoise(x, localNoise(a), 15, 3);
  return derivativeBands(x, d2, 5, undefined, undefined, limit).map((b) => b.wavenumber);
}

describe('possible shoulders against noise', () => {
  it('finds next to none in pure noise (it listed nearly 300 per spectrum before)', () => {
    let found = 0;
    for (let seed = 1; seed <= 100; seed++) found += shoulders(() => 0, 0.004, seed).length;
    expect(found).toBeLessThanOrEqual(1);
  });

  it('predicts the scatter of the second derivative of noise', () => {
    const x = Float64Array.from({ length: 4000 }, (_, i) => 2 * i);
    const noise = seededNoise(5, 0.01);
    const a = x.map(() => noise());
    const d2 = (secondDerivative(x, a, 15, 3) as Float64Array).slice(10, -10);
    const sd = Math.sqrt(d2.reduce((s, v) => s + v * v, 0) / d2.length);
    const said = derivativeNoise(
      x,
      x.map(() => 0.01),
      15,
      3,
    )[2000] as number;
    expect(said / sd).toBeGreaterThan(0.93);
    expect(said / sd).toBeLessThan(1.07);
  });

  it('still finds a real shoulder', () => {
    const y = (v: number) => gauss(v, 1700, 40) + 0.35 * gauss(v, 1660, 30);
    for (let seed = 1; seed <= 20; seed++)
      expect(shoulders(y, 0.004, seed).some((c) => Math.abs(c - 1660) < 8)).toBe(true);
  });

  it('holds on the wavelength axis of UV-Vis', () => {
    const x = Float64Array.from({ length: 551 }, (_, i) => 250 + i);
    let found = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const noise = seededNoise(seed, 0.004);
      const y = x.map((v) => 0.4 * gauss(v, 420, 90) + noise());
      const noiseLevel = localNoise(y, 101);
      found += shoulderSuggestions(
        x,
        y,
        DEFAULT_UVVIS_PEAKS,
        [{ wavelengthNm: 420 }],
        noiseLevel,
      ).length;
    }
    expect(found).toBeLessThanOrEqual(5);
  });
});
