// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assignAmide, structureShares } from '../src/core/ftir/amide';
import {
  derivativeBands,
  derivativeNoise,
  fitBands,
  secondDerivative,
} from '../src/core/ftir/bands';
import { kramersKronig } from '../src/core/ftir/kramersKronig';
import { matchSpectra } from '../src/core/ftir/match';
import { DEFAULT_FTIR_PROCESSING, processSpectrum, toAbsorbance } from '../src/core/ftir/process';
import { localNoise } from '../src/core/xrd/peaks/noise';

/* Reference values from scripts/validation/spectra/ftir_extras.py (numpy, scipy). */
const reference = JSON.parse(
  readFileSync(
    new URL('../tests/fixtures/validation/ftir-extras-reference.json', import.meta.url),
    'utf8',
  ),
) as {
  kk: { cases: { name: string; R: number[]; n: number[]; k: number[] }[] };
  amide: { absorbance: number[]; shares: Record<string, number> };
  match: { a: number[]; b: number[]; r: number };
};
const v = Float64Array.from({ length: 901 }, (_, i) => 400 + 4 * i);
const highest = (a: ArrayLike<number>) => Array.from(a).indexOf(Math.max(...Array.from(a)));

describe('Kramers–Kronig against exact Lorentz oscillators', () => {
  it.each(reference.kk.cases)('$name', (c) => {
    const own = kramersKronig(v, c.R);
    if (!own) throw new Error('no result');
    const inside = [...v.keys()].filter((i) => (v[i] as number) >= 500 && (v[i] as number) <= 3800);
    const worst = (a: Float64Array, b: number[]) =>
      Math.max(...inside.map((i) => Math.abs((a[i] as number) - (b[i] as number))));
    const scale = Math.max(...c.k);
    expect(worst(own.k, c.k) / scale).toBeLessThan(0.015);
    expect(worst(own.n, c.n) / scale).toBeLessThan(0.025);
    expect(highest(own.k)).toBe(highest(c.k));
  });

  it('is offered for reflectance spectra and never changes the input', () => {
    const c = reference.kk.cases[0];
    if (!c) throw new Error('no case');
    const values = Float64Array.from(c.R, (r) => 100 * r);
    const copy = values.slice();
    const settings = { ...DEFAULT_FTIR_PROCESSING, reflectance: 'kramers-kronig' as const };
    const spectrum = { wavenumber: v, values, kind: 'reflectance' as const };
    const out = processSpectrum({ ...spectrum, scale: 'percent' }, settings);
    expect(highest(out.absorbance)).toBe(highest(c.k));
    expect(values).toEqual(copy);
    expect(toAbsorbance(values, 'reflectance', 'percent', 'kramers-kronig')[5]).toBeNaN();
  });
});

describe('amide I', () => {
  it('finds the shares of three known bands within 0.1 percentage points', () => {
    const y = Float64Array.from(reference.amide.absorbance);
    const x = Float64Array.from(y, (_, i) => 1560 + i);
    const d2 = secondDerivative(x, y, 15, 3);
    if (!d2) throw new Error('no derivative');
    const noise = derivativeNoise(x, localNoise(y), 15, 3);
    const centres = derivativeBands(x, d2, 5, 1600, 1700, noise).map((b) => b.wavenumber);
    expect(centres).toHaveLength(3);
    const fit = fitBands(x, y, { fromCm: 1600, toCm: 1700, centres, profile: 'gaussian' });
    const shares = structureShares(fit.peaks, 'h2o');
    expect(shares.map((s) => s.structure)).toEqual(['helix', 'sheet', 'turn']);
    for (const s of shares)
      expect(Math.abs(s.percent - (reference.amide.shares[s.structure ?? ''] ?? NaN))).toBeLessThan(
        0.1,
      );
  });

  it('assigns by the listed positions and leaves out what is far from them', () => {
    expect(assignAmide(1656, 'h2o')).toBe('helix');
    expect(assignAmide(1645, 'd2o')).toBe('random');
    expect(assignAmide(1610, 'h2o')).toBeNull();
  });
});

describe('spectrum match', () => {
  it('gives the correlation coefficient of scipy', () => {
    const { a, b, r } = reference.match;
    const own = matchSpectra(
      { wavenumber: v, absorbance: Float64Array.from(a) },
      { wavenumber: v, absorbance: Float64Array.from(b) },
    );
    expect(Math.abs((own?.spectrum ?? NaN) - r)).toBeLessThan(1e-6);
  });
});
