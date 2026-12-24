import { meanScattering, qFromTwoTheta } from '../../../core/xrd/pdf/reduce';
import { ANODES } from '../../../core/xrd/radiation';
import { seededRandom } from '../../../core/xrd/synthetic';
import type { Pattern } from '../../../core/xrd/types';
import { factors } from './analysis';
import { initialPdfData, type PdfData, type PdfStructure } from './data';

/*
 * A made-up total scattering pattern with a known answer, for the example button and the tests:
 * a sphere of cerium dioxide in a glass capillary, Mo Kα1, by the Debye sum over all atom pairs.
 * It does not use the G(r) calculation of the fit. None of it is a measurement.
 */
export const EXAMPLE_PDF = { a: 5.411, uCe: 0.004, uO: 0.009, diameter: 30, composition: 'CeO2' };

const CENTRES = [
  [0, 0, 0],
  [0, 0.5, 0.5],
  [0.5, 0, 0.5],
  [0.5, 0.5, 0],
] as const;

/** Fluorite structure in its cubic cell, Fm-3m, written with the operators it needs. */
export const EXAMPLE_STRUCTURE: PdfStructure = {
  name: 'CeO2, fluorite structure (example)',
  formula: 'CeO2',
  crystalSystem: 'cubic',
  cell: { a: 5.42, b: 5.42, c: 5.42, alpha: 90, beta: 90, gamma: 90 },
  structure: {
    ops: ['', '-'].flatMap((sign) =>
      CENTRES.map((t) =>
        ['x', 'y', 'z'].map((v, i) => `${sign}${v}${t[i] === 0.5 ? '+1/2' : ''}`).join(','),
      ),
    ),
    atoms: [
      { label: 'Ce1', element: 'Ce', x: [0, 0, 0], occupancy: 1, uIso: 0.005, uAniso: null },
      {
        label: 'O1',
        element: 'O',
        x: [0.25, 0.25, 0.25],
        occupancy: 1,
        uIso: 0.005,
        uAniso: null,
      },
    ],
  },
};

const pattern = (id: string, name: string, twoTheta: Float64Array, intensity: Float64Array) =>
  ({
    id,
    name,
    source: 'synthetic',
    twoTheta,
    intensity,
    intensityUnit: 'counts',
    unitOrigin: 'generated',
    synthetic: true,
    notes: [],
  }) satisfies Pattern;

export function examplePatterns(): { scan: Pattern; container: Pattern } {
  const { a, uCe, uO, diameter } = EXAMPLE_PDF;
  const atoms: { x: number[]; ce: boolean }[] = [];
  const m = Math.ceil(diameter / 2 / a) + 1;
  for (let h = -m; h <= m; h++)
    for (let k = -m; k <= m; k++)
      for (let l = -m; l <= m; l++)
        for (const [tx, ty, tz] of CENTRES)
          for (const shift of [0, 0.25, -0.25]) {
            const x = [h + tx + shift, k + ty + shift, l + tz + shift].map((v) => v * a);
            if (Math.hypot(...x) <= diameter / 2) atoms.push({ x, ce: shift === 0 });
          }
  // Pairs by kind (O–O, Ce–O, Ce–Ce) and distance.
  const pairs = [0, 1, 2].map(() => new Map<number, number>());
  atoms.forEach((p, i) => {
    for (let j = 0; j < i; j++) {
      const o = atoms[j] as (typeof atoms)[number];
      const d = Math.round(
        1e4 *
          Math.hypot(
            (p.x[0] as number) - (o.x[0] as number),
            (p.x[1] as number) - (o.x[1] as number),
            (p.x[2] as number) - (o.x[2] as number),
          ),
      );
      const list = pairs[Number(p.ce) + Number(o.ce)] as Map<number, number>;
      list.set(d, (list.get(d) ?? 0) + 1);
    }
  });
  const twoTheta = Float64Array.from({ length: 1471 }, (_, i) => 3 + i / 10);
  const random = seededRandom(17);
  const noisy = (v: number) => {
    const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    return Math.max(0, Math.round(v + Math.sqrt(v) * normal));
  };
  const n = atoms.length;
  const ce = atoms.filter((p) => p.ce).length;
  const composition = { Ce: ce, O: n - ce };
  const container = new Float64Array(twoTheta.length);
  const intensity = twoTheta.map((t, i) => {
    const q = qFromTwoTheta(t, ANODES.Mo.kAlpha1);
    const fCe = meanScattering({ Ce: 1 }, factors, q).f;
    const fO = meanScattering({ O: 1 }, factors, q).f;
    const mean = meanScattering(composition, factors, q);
    let sum = 0;
    [
      [fO * fO, 2 * uO],
      [fO * fCe, uO + uCe],
      [fCe * fCe, 2 * uCe],
    ].forEach(([ff, u], kind) => {
      let part = 0;
      for (const [d, count] of pairs[kind] as Map<number, number>)
        part += (count * Math.sin((q * d) / 1e4)) / ((q * d) / 1e4);
      sum += (ff as number) * part * Math.exp((-(u as number) * q * q) / 2);
    });
    const polarisation = (1 + Math.cos((t * Math.PI) / 180) ** 2) / 2;
    // A Compton part that differs from the one taken off, as in a real measurement.
    const sample = 40 * polarisation * (mean.f2 + (2 * sum) / n + 0.75 * mean.compton);
    const glass = 6000 * Math.exp(-(((q - 1.6) / 0.8) ** 2)) + 3000 * Math.exp(-q / 5) + 300;
    container[i] = noisy(glass);
    return noisy(sample + glass);
  });
  return {
    scan: pattern('example-pdf', 'Example CeO2, 3 nm (synthetic)', twoTheta, intensity),
    container: pattern('example-container', 'Example container (synthetic)', twoTheta, container),
  };
}

export const examplePdf = (): PdfData => ({
  ...initialPdfData,
  ...examplePatterns(),
  composition: EXAMPLE_PDF.composition,
  radiation: { ...initialPdfData.radiation, kAlpha1Only: true },
  structure: EXAMPLE_STRUCTURE,
  fit: { ...initialPdfData.fit, qdamp: 0, particle: true, diameter: 40, rmax: 25 },
});
