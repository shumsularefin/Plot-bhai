// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import elements from '../data/uvvis/electronegativity.json';
import tables from '../data/uvvis/cie-1931-d65.json';
import { bandEdges, compoundElectronegativity } from '../src/core/uvvis/bandEdges';
import { sampleColour } from '../src/core/uvvis/colour';
import { isosbesticPoints } from '../src/core/uvvis/isosbestic';
import { gapConsensus, type GapEstimate } from '../src/core/uvvis/gapMethods';
import { parseFormula } from '../src/core/xrd/reference/search';

/* Reference values from scripts/validation/spectra/uvvis_extras.py (colour-science, scipy). */
const reference = JSON.parse(
  readFileSync(
    new URL('../tests/fixtures/validation/uvvis-extras-reference.json', import.meta.url),
    'utf8',
  ),
) as {
  colour: {
    fromNm: number;
    curves: {
      name: string;
      percent: number[];
      XYZ: number[];
      xy: number[];
      Lab: number[];
      rgb: number[];
    }[];
  };
  isosbestic: {
    fromNm: number;
    exact: { nm: number; share: number }[];
    twoSpecies: number[][];
    threeSpecies: number[][];
  };
};
const grid = (from: number, n: number) => Float64Array.from({ length: n }, (_, i) => from + i);
const worst = (a: readonly number[], b: readonly number[]) =>
  Math.max(...a.map((v, i) => Math.abs(v - (b[i] as number))));

describe('colour against colour-science', () => {
  it.each(reference.colour.curves)('$name', (c) => {
    const x = grid(reference.colour.fromNm, c.percent.length);
    const own = sampleColour(x, c.percent, tables);
    expect(own).not.toBeNull();
    if (!own) return;
    expect(worst(own.XYZ, c.XYZ)).toBeLessThan(0.001);
    expect(worst([own.x, own.y], c.xy)).toBeLessThan(1e-5);
    expect(worst(own.Lab, c.Lab)).toBeLessThan(0.002);
    expect(worst(own.rgb, c.rgb)).toBeLessThanOrEqual(1);
    expect(own.extended).toBe(false);
  });

  it('refuses a spectrum that does not cover the visible range', () => {
    const x = grid(450, 300);
    expect(
      sampleColour(
        x,
        x.map(() => 50),
        tables,
      ),
    ).toBeNull();
    const y = grid(300, 501).map((v) => (v === 550 ? NaN : 50));
    expect(sampleColour(grid(300, 501), y, tables)).toBeNull();
  });
});

describe('isosbestic points against the exact crossings', () => {
  const series = (list: number[][]) =>
    list.map((a) => ({
      wavelengthNm: grid(reference.isosbestic.fromNm, a.length),
      absorbance: Float64Array.from(a),
    }));

  it('finds every crossing of two species within 0.5 nm, and no other', () => {
    const r = isosbesticPoints(series(reference.isosbestic.twoSpecies));
    if (!r.ok) throw new Error(r.reason);
    const exact = reference.isosbestic.exact.filter((e) => e.share > 0.03).map((e) => e.nm);
    expect(r.points.map((p) => p.shared)).toEqual(exact.map(() => true));
    expect(
      worst(
        r.points.map((p) => p.wavelengthNm),
        exact,
      ),
    ).toBeLessThan(0.5);
  });

  it('does not call the moving crossings of three species isosbestic', () => {
    const r = isosbesticPoints(series(reference.isosbestic.threeSpecies));
    if (!r.ok) throw new Error(r.reason);
    expect(r.points.some((p) => p.shared)).toBe(false);
  });

  it('refuses identical spectra, and finds nothing when a dye only fades', () => {
    const first = reference.isosbestic.twoSpecies[0] as number[];
    expect(isosbesticPoints(series([first, first, first])).ok).toBe(false);
    const fading = [1, 0.8, 0.6, 0.4].map((f) => first.map((v) => v * f));
    const r = isosbesticPoints(series(fading));
    expect(r.ok && r.points).toEqual([]);
  });
});

describe('band edges from electronegativity', () => {
  /* Published X: Fe₂O₃ 5.88 and Cu₂O 5.32 eV, RSC Adv. 9 (2019) 8557, doi:10.1039/c8ra09929d, Table 2. */
  it.each([
    ['Fe2O3', 5.88],
    ['Cu2O', 5.32],
  ])('gives the published X of %s', (formula, published) => {
    const x = compoundElectronegativity(parseFormula(formula) ?? {}, elements.valuesEv);
    expect(x.ok && Math.abs(x.chiEv - published)).toBeLessThan(0.01);
  });

  it('gives edges one gap apart, and names an element without a value', () => {
    const e = bandEdges(5.81, 3.2);
    expect(e.conductionV).toBeCloseTo(-0.29, 10);
    expect(e.valenceV).toBeCloseTo(2.91, 10);
    expect(compoundElectronegativity({ Ce: 1, O: 2 }, elements.valuesEv)).toEqual({
      ok: false,
      missing: ['Ce'],
    });
  });
});

describe('recommended band gap', () => {
  const e = (egEv: number, counted: boolean): GapEstimate => ({
    reading: 'sigmoid',
    egEv,
    sigma: 0.001,
    counted,
    why: '',
  });
  it('takes the spread of the methods that count', () => {
    const c = gapConsensus({ egEv: 3.2, egSigma: 0.002 }, [
      e(3.2, true),
      e(3.26, true),
      e(2.9, false),
    ]);
    expect(c?.uncertainty).toBeCloseTo(0.03, 10);
    expect(c?.methods).toBe(2);
    expect(gapConsensus({ egEv: 3.2, egSigma: 0.002 }, [e(2.9, false)])?.uncertainty).toBeNull();
    expect(gapConsensus(null, [e(3.2, true)])).toBeNull();
  });
});
