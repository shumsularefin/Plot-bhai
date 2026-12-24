import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rFactors, volumeFractions, type RFactor } from '../src/core/xrd/analysis/directComparison';
import { onAxis, patternDifference, patternMap } from '../src/core/xrd/analysis/comparePatterns';
import { faultFactors, stackingFaults, twinFaults } from '../src/core/xrd/analysis/stackingFaults';
import { thermalExpansion } from '../src/core/xrd/analysis/thermalExpansion';
import { vegardComposition } from '../src/core/xrd/analysis/vegard';
import { correctWidth } from '../src/core/xrd/instrument/correction';
import { tchFwhm } from '../src/core/xrd/instrument/voigt';
import { extrapolateLattice } from '../src/core/xrd/reference/extrapolate';
import type { LatticePeak, LatticeSystem } from '../src/core/xrd/reference/lattice';
import type { FormFactors } from '../src/core/xrd/reference/powder';
import type { StoredStructure } from '../src/core/xrd/reference/types';
import { dispersionFor, type DispersionFile } from '../src/core/xrd/rietveld/dispersion';
import {
  sameDirection,
  sizeCoefficient,
  voigtBreadth,
  warrenAverbach,
  type OrderPeak,
} from '../src/core/xrd/size/warrenAverbach';
import { heatColour, heatFraction, heatRange } from '../src/ui/plot/HeatMap';
import dispersionTable from '../data/reference/anomalous-dispersion.json';
import scattering from '../data/reference/scattering-factors.json';

const read = (name: string) =>
  JSON.parse(readFileSync(`tests/fixtures/validation/${name}`, 'utf8'));

/** scripts/validation/powder/reference.py: numpy, scipy and pymatgen. */
const reference = read('powder-extras-reference.json') as {
  wavelength: number;
  extrapolation: {
    system: LatticeSystem;
    sigma: number;
    peaks: LatticePeak[];
    parameters: number[];
    sigmas: number[];
    volume: number;
    truth: number[];
  }[];
  nelsonRiley: { intercept: number; slope: number };
  warrenAverbach: {
    orders: OrderPeak[];
    areaSize: number;
    volumeSize: number;
    strain: number;
  };
  expansion: {
    t: number[];
    value: number[];
    sigma: number;
    fits: { order: 1 | 2 | 3; alpha: number; sigma: number; mean: number }[];
  };
};
const CU = reference.wavelength;

describe('extrapolated lattice parameters', () => {
  it.each(reference.extrapolation)(
    'refines $system cell and displacement as scipy least_squares does',
    ({ system, sigma, peaks, parameters, sigmas, volume, truth }) => {
      const outcome = extrapolateLattice(
        system,
        peaks.map((p) => ({ ...p, sigma })),
        CU,
        'displacement',
      );
      if (!outcome.ok) throw new Error(outcome.reason);
      const { fit, drift, uncorrected } = outcome.result;
      const mine = [...fit.edges.map((e) => e.a), ...(fit.beta ? [fit.beta] : []), drift];
      expect(mine).toHaveLength(parameters.length);
      mine.forEach((m, i) => {
        const s = sigmas[i] as number;
        expect(Math.abs(m.value - (parameters[i] as number))).toBeLessThan(0.05 * s);
        expect(m.sigma / s).toBeCloseTo(1, 2);
      });
      expect(fit.volume.value).toBeCloseTo(volume, 2);
      // Closer to the true a than without the correction.
      const off = (a: number) => Math.abs(a - (truth[0] as number));
      expect(off(mine[0]?.value as number)).toBeLessThan(
        off(uncorrected.edges[0]?.a.value as number) / 4,
      );
    },
  );

  it('is the Nelson-Riley straight line of a against f for a cubic crystal (numpy.polyfit)', () => {
    const peaks = reference.extrapolation[0]?.peaks.map((p) => ({ ...p, sigma: 0.005 })) ?? [];
    const outcome = extrapolateLattice('cubic', peaks, CU, 'nelson-riley');
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.result.intercept).toBeCloseTo(reference.nelsonRiley.intercept, 5);
    expect(outcome.result.slope).toBeCloseTo(reference.nelsonRiley.slope, 5);
    for (const p of outcome.result.points) expect(p.a).toBeGreaterThan(3.61);
  });

  it('brings measured ceria (round robin, annealed) from 5.406 to within 0.001 Å of 5.411', () => {
    const { sharp } = read('ceria-round-robin-peaks.json') as { sharp: LatticePeak[] };
    const outcome = extrapolateLattice('cubic', sharp, CU, 'nelson-riley');
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.result.uncorrected.edges[0]?.a.value).toBeLessThan(5.407);
    expect(Math.abs(outcome.result.intercept - 5.411)).toBeLessThan(0.001);
  });

  it('refuses without a spare peak, and cos²θ without high-angle peaks', () => {
    const peaks = reference.extrapolation[0]?.peaks ?? [];
    const two = extrapolateLattice('cubic', peaks.slice(0, 2), CU, 'nelson-riley');
    expect(two).toMatchObject({ ok: false });
    expect(extrapolateLattice('cubic', peaks.slice(0, 5), CU, 'bradley-jay')).toMatchObject({
      ok: false,
    });
  });
});

describe("composition from Vegard's law", () => {
  const e = (value: number, sigma = 0) => ({ value, sigma });

  it('inverts the measured Si-Ge relation of Dismukes et al. (1964)', () => {
    for (const x of [0.1, 0.35, 0.8]) {
      const outcome = vegardComposition({
        measured: e(5.431 + 0.2 * x + 0.027 * x * x, 0.0005),
        a: e(5.431),
        b: e(5.658),
        bowing: 0.027,
      });
      if (!outcome.ok) throw new Error(outcome.reason);
      expect(outcome.x.value).toBeCloseTo(x, 9);
      expect(outcome.x.sigma).toBeCloseTo(0.0005 / (0.2 + 0.054 * x), 9);
    }
  });

  it('works when the cell shrinks and refuses what cannot be a mixture', () => {
    const shrink = vegardComposition({ measured: e(4.9), a: e(5), b: e(4.8), bowing: 0 });
    expect(shrink.ok && shrink.x.value).toBeCloseTo(0.5, 12);
    const outside = { measured: e(5.2, 0.001), a: e(5), b: e(5.1), bowing: 0 };
    expect(vegardComposition(outside).ok).toBe(false);
    const same = { measured: e(5, 0.01), a: e(5), b: e(5.01), bowing: 0 };
    expect(vegardComposition(same).ok).toBe(false);
    expect(vegardComposition({ measured: e(5), a: e(0), b: e(5.1), bowing: 0 }).ok).toBe(false);
  });
});

describe('Warren-Averbach', () => {
  const known = reference.warrenAverbach;
  const orders = known.orders.map((o) => ({
    ...o,
    fwhmSigma: 0.002,
    etaSigma: 0.01,
    instrumentSigma: 0.001,
  }));

  it('recovers the sizes and strain of scipy Voigt profiles with an instrument', () => {
    const outcome = warrenAverbach(orders, CU);
    if (!outcome.ok) throw new Error(outcome.reason);
    const { areaSize, volumeSize, strain, hook } = outcome.result;
    // The pseudo-Voigt that is fitted differs from a Voigt by about 1 %.
    expect(Math.abs(areaSize.value / known.areaSize - 1)).toBeLessThan(0.03);
    expect(Math.abs(volumeSize.value / known.volumeSize - 1)).toBeLessThan(0.02);
    expect(Math.abs((strain?.value ?? 0) / known.strain - 1)).toBeLessThan(0.03);
    expect(hook).toBe(false);
    expect(areaSize.sigma).toBeGreaterThan(0);
    expect(sizeCoefficient(outcome.result, 0)).toBe(1);
  });

  it('leaves the sample width when the instrument is removed as a Voigt', () => {
    // The sample part of the same profiles: β_L = 0.004 Å⁻¹, β_G = 0.002 Å⁻¹ and 0.2 % strain.
    for (const o of orders) {
      const theta = (o.twoTheta * Math.PI) / 360;
      const toDeg = (CU / Math.cos(theta)) * (180 / Math.PI);
      const s = (2 * Math.sin(theta)) / CU;
      const gauss = Math.hypot(0.002, Math.sqrt(2 * Math.PI) * 0.002 * s) * toDeg;
      const truth = tchFwhm(
        2 * Math.sqrt(Math.LN2 / Math.PI) * gauss,
        (2 / Math.PI) * 0.004 * toDeg,
      );
      const { width } = correctWidth(o.fwhm, o.instrument, 'voigt', o.eta, o.instrumentEta);
      expect(Math.abs(width / truth - 1)).toBeLessThan(0.005);
    }
  });

  it('agrees with the published analysis of the ceria round robin', () => {
    const ceria = read('ceria-round-robin-peaks.json') as {
      orders: OrderPeak[];
      published: { areaSize: number; volumeSize: number; strain: number };
    };
    const outcome = warrenAverbach(ceria.orders, CU);
    if (!outcome.ok) throw new Error(outcome.reason);
    const { areaSize, volumeSize, strain } = outcome.result;
    // Seven laboratories got D_V 21.3 to 25.1 nm and D_A 16.5 to 19.8 nm (table 3).
    expect(Math.abs(volumeSize.value / ceria.published.volumeSize - 1)).toBeLessThan(0.02);
    expect(Math.abs(areaSize.value / ceria.published.areaSize - 1)).toBeLessThan(0.05);
    expect(Math.abs((strain?.value ?? 0) - ceria.published.strain)).toBeLessThan(
      2 * (strain?.sigma ?? 0),
    );
  });

  it('refuses one order, neighbouring peaks and peaks as narrow as the instrument', () => {
    const [first, second] = orders as [OrderPeak, OrderPeak];
    expect(warrenAverbach([first], CU).ok).toBe(false);
    expect(warrenAverbach([first, { ...first, twoTheta: 45 }], CU).ok).toBe(false);
    expect(warrenAverbach([first, { ...second, instrument: second.fwhm * 0.9 }], CU).ok).toBe(
      false,
    );
  });

  it('knows the breadth of a Voigt and the orders of a direction', () => {
    expect(voigtBreadth(1, 0)).toBe(1);
    expect(voigtBreadth(0, 1)).toBeCloseTo(1, 12);
    expect(voigtBreadth(3, 0.5)).toBeCloseTo(voigtBreadth(3.0000001, 0.5), 6);
    expect(sameDirection([1, 1, 1], [2, 2, 2])).toBe(true);
    expect(sameDirection([1, 1, 1], [2, 0, 0])).toBe(false);
  });
});

describe('fcc stacking faults', () => {
  const simulated = read('fcc-faults.json') as {
    a: number;
    wavelength: number;
    cases: {
      alpha: number;
      beta: number;
      peaks: { hkl: [number, number, number]; tt: number }[];
    }[];
  };
  const peaksOf = (c: (typeof simulated.cases)[number]) =>
    c.peaks.map((p) => ({ hkl: p.hkl, twoTheta: p.tt, sigma: 0.002 }));

  it('sums the published shift and broadening factors', () => {
    const shifts = { '1,1,1': 1 / 4, '2,0,0': -1 / 2, '2,2,0': 1 / 4, '3,1,1': -1 / 11 };
    for (const [hkl, g] of Object.entries(shifts))
      expect(
        faultFactors(hkl.split(',').map(Number) as [number, number, number]).shift,
      ).toBeCloseTo(g, 12);
    expect(faultFactors([1, 1, 1]).broadening).toBeCloseTo(Math.sqrt(3) / 4, 12);
    expect(faultFactors([2, 0, 0]).broadening).toBeCloseTo(1, 12);
  });

  it('recovers α from simulated faulted stacks (scripts/validation/powder/fcc_faults.py)', () => {
    for (const c of simulated.cases) {
      const outcome = stackingFaults(peaksOf(c), simulated.wavelength);
      if (!outcome.ok) throw new Error(outcome.reason);
      expect(Math.abs(outcome.result.alpha.value - c.alpha)).toBeLessThan(0.001);
      expect(outcome.result.significant).toBe(c.alpha > 0);
    }
  });

  it('is not fooled by a displaced sample or another cell', () => {
    const c = simulated.cases[2] as (typeof simulated.cases)[number];
    const moved = peaksOf(c).map((p) => ({
      ...p,
      twoTheta: p.twoTheta - 0.08 * Math.cos((p.twoTheta * Math.PI) / 360),
    }));
    const outcome = stackingFaults(moved, simulated.wavelength);
    expect(outcome.ok && Math.abs(outcome.result.alpha.value - c.alpha)).toBeLessThan(0.001);
  });

  it('refuses too few peaks and shifts of the wrong sign', () => {
    const c = simulated.cases[4] as (typeof simulated.cases)[number];
    expect(stackingFaults(peaksOf(c).slice(0, 3), simulated.wavelength).ok).toBe(false);
    const clean = simulated.cases[0] as (typeof simulated.cases)[number];
    const mirrored = peaksOf(c).map((p, i) => ({
      ...p,
      twoTheta: 2 * (clean.peaks[i]?.tt as number) - p.twoTheta,
    }));
    expect(stackingFaults(mirrored, simulated.wavelength).ok).toBe(false);
  });

  it('gives the twin probability from the sizes along [111] and [100]', () => {
    const [a, alpha, beta, d] = [3.6, 0.01, 0.02, 300];
    const size = (v: number) => ({ value: 1 / (1 / d + ((1.5 * alpha + beta) * v) / a), sigma: 1 });
    const twins = twinFaults(size(Math.sqrt(3) / 4), size(1), a, { value: alpha, sigma: 0.001 });
    expect(twins.beta.value).toBeCloseTo(beta, 12);
  });
});

describe('volume fractions by direct comparison', () => {
  const iron = (a: number, body: boolean) => {
    const ops: string[] = [];
    for (const p of ['x,y,z', 'x,z,y', 'y,x,z', 'y,z,x', 'z,x,y', 'z,y,x'])
      for (const s of [0, 1, 2, 3, 4, 5, 6, 7])
        for (const t of body
          ? [
              ['', '', ''],
              ['+1/2', '+1/2', '+1/2'],
            ]
          : [
              ['', '', ''],
              ['+1/2', '+1/2', ''],
              ['+1/2', '', '+1/2'],
              ['', '+1/2', '+1/2'],
            ])
          ops.push(
            p
              .split(',')
              .map((v, i) => `${(s >> i) & 1 ? '-' : ''}${v}${t[i]}`)
              .join(','),
          );
    const structure: StoredStructure = {
      ops,
      atoms: [{ label: 'Fe', element: 'Fe', x: [0, 0, 0], occupancy: 1, uIso: null, uAniso: null }],
    };
    return { cell: { a, b: a, c: a, alpha: 90, beta: 90, gamma: 90 }, structure };
  };
  const factors = scattering.factors as unknown as FormFactors;
  const dispersion = dispersionFor(dispersionTable as unknown as DispersionFile, 'Cr');
  const of = (body: boolean, a: number) =>
    rFactors(iron(a, body), 2.29092, factors, dispersion ?? {})?.lines ?? [];
  const at = (lines: RFactor[], n: number) =>
    lines.find((l) => l.hkl[0]?.reduce((s, h) => s + h * h, 0) === n)?.r ?? NaN;

  it('gives the R values of ASTM E975 table 1 (Cr Kα)', () => {
    const [alpha, gamma] = [of(true, 2.8664), of(false, 3.6)];
    // Table 1: α 110, 200, 211 and γ 200, 220, partly from quotations of the standard, not its text.
    const table: [RFactor[], number, number][] = [
      [alpha, 2, 101.5],
      [alpha, 4, 20.73],
      [alpha, 6, 190.8],
      [gamma, 4, 34.78],
      [gamma, 8, 47.88],
    ];
    const ratios = table.map(([lines, n, r]) => at(lines, n) / r);
    for (const q of ratios) expect(Math.abs(q / (ratios[0] as number) - 1)).toBeLessThan(0.02);
    expect(Math.abs((ratios[0] as number) - 1)).toBeLessThan(0.05);
  });

  it('returns the fractions that made the intensities, less the carbides', () => {
    const line = (r: number, v: number, wobble = 1) => ({ intensity: r * v * wobble, sigma: 0, r });
    const outcome = volumeFractions(
      [
        { id: 'ferrite', lines: [line(20.73, 0.8, 1.05), line(190.8, 0.8, 0.95)] },
        { id: 'austenite', lines: [line(34.78, 0.2), line(47.88, 0.2)] },
      ],
      0.05,
    );
    if (!outcome.ok) throw new Error(outcome.reason);
    const [f, g] = outcome.fractions;
    expect(f?.fraction).toBeCloseTo(0.76, 10);
    expect(g?.fraction).toBeCloseTo(0.19, 10);
    // Scatter 5 % between the ferrite lines: x(1 − x)·0.05·0.95.
    expect(g?.sigma).toBeCloseTo(0.95 * 0.2 * 0.8 * 0.05, 10);
    expect(
      volumeFractions([
        { id: 'a', lines: [] },
        { id: 'b', lines: [line(1, 1)] },
      ]).ok,
    ).toBe(false);
  });
});

describe('thermal expansion', () => {
  const { t, value, sigma, fits } = reference.expansion;
  const points = t.map((x, i) => ({ t: x, value: value[i] as number, sigma }));

  it.each(fits)('order $order as numpy.polyfit', ({ order, alpha, sigma: s, mean }) => {
    const outcome = thermalExpansion(points, order, 25);
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.fit.alpha.value / alpha).toBeCloseTo(1, 7);
    expect(outcome.fit.alpha.sigma / s).toBeCloseTo(1, 6);
    expect(outcome.fit.mean.value / mean).toBeCloseTo(1, 7);
  });

  it('refuses a curve through too few temperatures', () => {
    expect(thermalExpansion(points.slice(0, 2), 1, 25).ok).toBe(false);
    expect(thermalExpansion(points.slice(0, 3), 2, 25).ok).toBe(false);
  });
});

describe('comparing patterns', () => {
  const curve = (f: (x: number) => number, from = 10, to = 90, n = 801) => {
    const x = Float64Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
    return { x, y: x.map(f) };
  };
  const peak = (x: number) => 100 * Math.exp(-(((x - 44) / 0.3) ** 2)) + 5;

  it('turns 2θ into d and Q (pymatgen: Cu 111, a = 3.6149 Å, 43.318° for Cu Kα1)', () => {
    const at = { x: Float64Array.of(43.317960025821314), y: Float64Array.of(1) };
    expect(onAxis(at, 'd', CU).x[0]).toBeCloseTo(3.6149 / Math.sqrt(3), 10);
    expect(onAxis(at, 'q', CU).x[0]).toBeCloseTo((2 * Math.PI * Math.sqrt(3)) / 3.6149, 10);
    const d = onAxis(curve(peak), 'd', CU);
    expect([...d.x].every((v, i) => i === 0 || v > (d.x[i - 1] as number))).toBe(true);
  });

  it('keeps the area of a peak in the map and leaves gaps empty', () => {
    const map = patternMap([curve(peak), curve(peak, 40, 50, 101)], 20, 80, 120);
    const area = (row: Float64Array | undefined) =>
      [...(row ?? [])].reduce((s, v) => s + (Number.isNaN(v) ? 0 : v - 5), 0) * 0.5;
    const truth = 100 * 0.3 * Math.sqrt(Math.PI);
    expect(area(map.rows[0]) / truth).toBeCloseTo(1, 2);
    expect(area(map.rows[1]) / truth).toBeCloseTo(1, 1);
    expect(map.rows[1]?.[0]).toBeNaN();
    expect(patternMap([curve((x) => x)], 20, 30, 1000).rows[0]?.[505]).toBeCloseTo(25.055, 9);
  });

  it('finds the scale and leaves only what differs', () => {
    const a = curve((x) => 3 * peak(x));
    const b = curve(peak, 30, 60, 1201);
    const same = patternDifference(a, b, 'fit');
    expect(same?.scale).toBeCloseTo(3, 3);
    expect(same?.relative).toBeLessThan(1e-3);
    expect(same?.x[0]).toBeCloseTo(30, 9);
    expect(patternDifference(a, b, 'none')?.scale).toBe(1);
    expect(patternDifference(a, curve(peak, 95, 99, 11), 'fit')).toBeNull();
  });

  it('colours run from the lowest to the highest value on every scale', () => {
    const rows = [Float64Array.of(1, 10, NaN, 1000)];
    for (const scale of ['linear', 'sqrt', 'log'] as const) {
      const range = heatRange(rows, scale);
      expect(heatFraction(1, range, scale)).toBeCloseTo(0, 12);
      expect(heatFraction(1000, range, scale)).toBeCloseTo(1, 12);
    }
    expect(heatFraction(10, heatRange(rows, 'log'), 'log')).toBeCloseTo(1 / 3, 12);
    expect(heatColour(0)).toEqual([68, 1, 84]);
    expect(heatColour(1)).toEqual([253, 231, 37]);
  });
});
