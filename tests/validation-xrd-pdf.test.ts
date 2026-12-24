/**
 * Pair distribution functions against diffpy.srreal, an independent Debye sum with xraylib
 * scattering, and a measured G(r) of nickel. Made by scripts/validation/xrd/pdf_reference.py.
 */
import { describe, expect, it } from 'vitest';
import scattering from '../data/reference/scattering-factors.json';
import {
  bareG,
  envelope,
  limitRange,
  listPairs,
  rangeKernel,
  rippleMargin,
} from '../src/core/xrd/pdf/calc';
import { fitPdf, type PdfModel } from '../src/core/xrd/pdf/fit';
import { distancePeaks } from '../src/core/xrd/pdf/peaks';
import { meanScattering, qFromTwoTheta, reducePattern } from '../src/core/xrd/pdf/reduce';
import type { Crystal, FormFactors } from '../src/core/xrd/reference/powder';
import { parseSymop } from '../src/core/xrd/reference/symmetry';
import reference from './fixtures/validation/xrd-pdf.json';

const factors = scattering.factors as unknown as FormFactors;
const atom = (element: string, x: [number, number, number], uIso: number) => ({
  label: element,
  element,
  x,
  occupancy: 1,
  uIso,
  uAniso: null,
});
const nickel = (a: number, u: number): Crystal => ({
  cell: { a, b: a, c: a, alpha: 90, beta: 90, gamma: 90 },
  ops: ['x,y,z', 'x,y+1/2,z+1/2', 'x+1/2,y,z+1/2', 'x+1/2,y+1/2,z'].map(parseSymop),
  atoms: [atom('Ni', [0, 0, 0], u)],
});
const x = 0.3053;
const rutile: Crystal = {
  cell: { a: 4.594, b: 4.594, c: 2.959, alpha: 90, beta: 90, gamma: 90 },
  ops: ['x,y,z', '-x,-y,z', '-y+1/2,x+1/2,z+1/2', 'y+1/2,-x+1/2,z+1/2'].map(parseSymop),
  atoms: [atom('Ti', [0, 0, 0], 0.004), atom('O', [x, x, 0], 0.006)],
};

describe('pair distribution function', () => {
  it('calculates G(r) of crystals and a sphere as diffpy.srreal does', () => {
    const cases = [
      { crystal: nickel(3.524, 0.005), kind: 'cubic', u: [0.005] },
      { crystal: rutile, kind: 'tetragonal', u: [0.004, 0.006] },
      { crystal: nickel(3.524, 0.006), kind: 'cubic', u: [0.006] },
    ] as const;
    reference.calculated.forEach((ref, i) => {
      const { crystal, kind, u } = cases[i] as (typeof cases)[number];
      const s = ref.settings as { qmin: number; qmax: number; qdamp: number } & {
        delta2?: number;
        diameter?: number;
      };
      const dr = 0.02;
      const n = Math.ceil((20 + rippleMargin(s.qmax)) / dr);
      const pairs = listPairs(crystal, kind, factors, n * dr);
      const g = bareG(pairs, crystal.cell, u, s.delta2 ?? 0, dr, n).map(
        (v, k) => v * envelope((k + 1) * dr, s.qdamp, s.diameter ?? null),
      );
      const got = limitRange(g, rangeKernel({ ...s, lorch: false }, dr, n), dr, 1000);
      const misfit = (mine: Float64Array, theirs: number[]) => {
        let diff = 0;
        let sum = 0;
        ref.r.forEach((r, k) => {
          if (r < 1) return;
          diff += ((mine[Math.round(r / dr) - 1] as number) - (theirs[k] as number)) ** 2;
          sum += (theirs[k] as number) ** 2;
        });
        return Math.sqrt(diff / sum);
      };
      expect(misfit(g, ref.whole), ref.name).toBeLessThan(1e-5);
      // diffpy.srreal cuts at the nearest point of its FFT grid (0.08 Å⁻¹ apart), not at Qmax.
      expect(misfit(got, ref.g), ref.name).toBeLessThan(0.02);
    });
  });

  it('recovers G(r) from a simulated pattern with container, Compton and noise', () => {
    const c = reference.cluster;
    const q = Float64Array.from(c.twoTheta, (t) => qFromTwoTheta(t, c.wavelength));
    for (const compton of [true, false]) {
      const out = reducePattern({
        q,
        intensity: Float64Array.from(c.measured),
        container: { q, intensity: Float64Array.from(c.container) },
        containerScale: 1,
        composition: { Ni: 1 },
        factors,
        wavelengthA: c.wavelength,
        tube: true,
        muR: 0,
        compton,
        qmin: c.qmin,
        qmax: c.qmax,
        qmaxInst: c.qmax,
        rpoly: 0.9,
        lorch: false,
        rmax: 20,
        dr: 0.05,
        counts: false,
      });
      if (!out.ok) throw new Error(out.error);
      const { r, g } = out.result;
      let [top, gg, tt] = [0, 0, 0];
      const at = c.r.map((v, i) => (v > 1.5 ? i : -1)).filter((i) => i >= 0);
      for (const i of at) {
        top += (g[i] as number) * (c.g[i] as number);
        gg += (g[i] as number) ** 2;
        tt += (c.g[i] as number) ** 2;
      }
      const scale = top / tt;
      const diff = at.reduce(
        (sum, i) => sum + ((g[i] as number) - scale * (c.g[i] as number)) ** 2,
        0,
      );
      const first = distancePeaks(r, g, 1.5, c.qmax, false).find((p) => !p.ripple);
      expect(Math.abs((first?.r as number) - c.a / Math.SQRT2)).toBeLessThan(0.01);
      expect(Math.sqrt(diff / gg)).toBeLessThan(0.05);
      // The Compton part is rough, so the scale is not absolute.
      expect(scale).toBeGreaterThan(compton ? 0.9 : 0.6);
      expect(scale).toBeLessThan(compton ? 1.15 : 0.7);
    }
  });

  it('has a rough Compton part: too high, by up to twice at low Q for heavy atoms', () => {
    for (const c of reference.compton)
      c.q.forEach((q, i) => {
        const got = meanScattering({ [c.element]: 1 }, factors, q).compton;
        const ratio = got / (c.xraylib[i] as number);
        expect(ratio, c.element).toBeGreaterThan(1);
        expect(ratio, c.element).toBeLessThan(q > 12 ? 1.6 : 2.2);
      });
  });

  it('fits the measured nickel G(r) as SciPy with diffpy.srreal does', () => {
    const { nickel: ni } = reference;
    const model: PdfModel = {
      factors,
      crystal: nickel(3.52, 0.005),
      kind: 'cubic',
      scale: 1,
      qdamp: 0.05,
      delta2: 1,
      diameter: null,
      u: null,
      refine: { cell: true, u: true, qdamp: true, delta2: true, diameter: false },
      qmin: 0,
      qmax: ni.qmax,
      lorch: false,
      rmin: ni.rmin,
      rmax: ni.rmax,
    };
    const out = fitPdf({ r: Float64Array.from(ni.r), g: Float64Array.from(ni.g) }, model);
    if (!out.ok) throw new Error(out.error);
    const value = (name: string) => out.fit.parameters.find((p) => p.name === name)?.value ?? NaN;
    expect(value('scale') / ni.fit.scale).toBeCloseTo(1, 3);
    expect(Math.abs(value('a') - ni.fit.a)).toBeLessThan(2e-5);
    expect(value('U Ni') / ni.fit.u).toBeCloseTo(1, 3);
    expect(value('qdamp') / ni.fit.qdamp).toBeCloseTo(1, 3);
    expect(value('delta2') / ni.fit.delta2).toBeCloseTo(1, 3);
    expect(out.fit.rw / ni.fit.rw).toBeCloseTo(1, 3);
  });
});
