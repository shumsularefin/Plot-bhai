// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CUBIC_MATERIALS,
  elasticConstants,
  kronerShear,
  type AveragingModel,
} from '../src/core/xrd/stress/elastic';
import { stressFromTilts } from '../src/core/xrd/stress/sin2psi';

/*
 * Residual stress against scripts/validation/xrd/stress_reference.py (numerical averages of the
 * full elastic tensors with NumPy, and a stress tensor projected on each tilt fitted with SciPy),
 * and against published values: the shear moduli of the source table and the diffraction elastic
 * constants measured by Gnäupel-Herold, Brand and Prask, as listed in NISTIR 6944, Table 1.
 */

interface Constants {
  s1: number;
  halfS2: number;
}
interface Fixture {
  constants: ({
    material: string;
    hkl: [number, number, number];
    kronerShear: number;
  } & Record<'reuss' | 'voigt' | 'kroner', Constants>)[];
  tilts: {
    s1: number;
    halfS2: number;
    d0: number;
    normal: number;
    shear: number;
    sigmaD: number;
    rows: { psi: number; d: number; noisy: number }[];
    fit: { p: number[]; se: number[]; chi2: number };
  };
}
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/validation/xrd-stress.json', import.meta.url), 'utf-8'),
) as Fixture;
const material = (id: string) => {
  const found = CUBIC_MATERIALS.find((m) => m.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe('diffraction elastic constants', () => {
  it('match numerical averages of the elastic tensors', () => {
    expect(fixture.constants).toHaveLength(15);
    for (const row of fixture.constants) {
      const m = material(row.material);
      for (const model of ['reuss', 'voigt', 'kroner'] as const) {
        const got = elasticConstants(m, row.hkl, model) as Constants;
        expect(got.s1).toBeCloseTo(row[model].s1, 8);
        expect(got.halfS2).toBeCloseTo(row[model].halfS2, 8);
      }
      expect(kronerShear(m)).toBeCloseTo(row.kronerShear, 7);
    }
  });

  it('give the Kröner shear moduli printed in the source table', () => {
    // Ledbetter and Kim, Table 7.1, column G (GPa).
    expect(kronerShear(material('fe-alpha'))).toBeCloseTo(82.448, 2);
    expect(kronerShear(material('fe-gamma'))).toBeCloseTo(93.056, 1);
    expect(kronerShear(material('cu'))).toBeCloseTo(47.86, 1);
  });

  it('agree with measured constants within 13 %', () => {
    // NISTIR 6944, Table 1: ½S2, TPa⁻¹. All but Cu 311 agree within 8 %; the report says that the
    // copper sample was textured.
    const measured: [string, [number, number, number], number][] = [
      ['fe-alpha', [2, 0, 0], 7.522],
      ['fe-alpha', [2, 1, 1], 5.342],
      ['al', [3, 1, 1], 19.069],
      ['al', [3, 3, 1], 17.808],
      ['cu', [3, 1, 1], 10.51],
      ['cu', [2, 0, 0], 13.66],
    ];
    for (const [id, hkl, value] of measured)
      for (const model of ['kroner', 'hill'] as AveragingModel[]) {
        const got = elasticConstants(material(id), hkl, model) as Constants;
        expect(Math.abs(got.halfS2 / value - 1), `${id} ${hkl.join('')} ${model}`).toBeLessThan(
          0.13,
        );
      }
  });

  it('refuses impossible stiffnesses', () => {
    expect(elasticConstants({ c11: 100, c12: 120, c44: 50 }, [1, 1, 1], 'hill')).toBeNull();
    expect(elasticConstants(material('al'), [0, 0, 0], 'hill')).toBeNull();
  });
});

describe('sin²ψ analysis', () => {
  const t = fixture.tilts;
  const constants = { s1: t.s1, halfS2: t.halfS2 };

  it('finds the normal and shear stress of a full stress tensor', () => {
    const outcome = stressFromTilts(
      t.rows.map((r) => ({ psiDeg: r.psi, d: r.d, dSigma: null })),
      constants,
      t.d0,
    );
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.result.normal).toBeCloseTo(t.normal, 4);
    expect(outcome.result.shear).toBeCloseTo(t.shear, 4);
  });

  it('gives the coefficients and uncertainties of a SciPy fit', () => {
    const outcome = stressFromTilts(
      t.rows.map((r) => ({ psiDeg: r.psi, d: r.noisy, dSigma: t.sigmaD })),
      constants,
      t.d0,
    );
    if (!outcome.ok) throw new Error(outcome.error);
    const r = outcome.result;
    const scale = Math.sqrt(Math.max(1, t.fit.chi2));
    expect(r.a).toBeCloseTo(t.fit.p[0] as number, 9);
    expect(r.b).toBeCloseTo(t.fit.p[1] as number, 9);
    expect(r.c).toBeCloseTo(t.fit.p[2] as number, 9);
    expect(r.reducedChi2).toBeCloseTo(t.fit.chi2, 5);
    expect(r.bSigma / ((t.fit.se[1] as number) * scale)).toBeCloseTo(1, 5);
    expect(Math.abs(r.normal - t.normal)).toBeLessThan(3 * r.normalSigma);
  });
});
