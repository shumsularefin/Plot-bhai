// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Fft3, fftSize } from '../src/core/math/fft';
import {
  formulaSum,
  refinementCif,
  finalStructure,
  cellOf,
} from '../src/core/xrd/export/refinementCif';
import type { FormFactors } from '../src/core/xrd/reference/powder';
import { phaseFromCif } from '../src/core/xrd/reference/fromCif';
import { parseSymop } from '../src/core/xrd/reference/symmetry';
import type { ReferenceFamilyFile, StoredStructure } from '../src/core/xrd/reference/types';
import { partitionQuality } from '../src/core/xrd/rietveld/partition';
import {
  DEFAULT_CHOICES,
  refineRietveld,
  type RietveldResult,
} from '../src/core/xrd/rietveld/refine';
import {
  contourSegments,
  densityMaps,
  grdFile,
  shortestDistance,
} from '../src/core/xrd/structure/density';
import { drawSection, niceStep } from '../src/core/xrd/structure/densitySection';
import { shelxHkl, structureFactors } from '../src/core/xrd/structure/structureFactors';
import { DEFAULT_RIETVELD } from '../src/modules/xrd/data';
import { densityMethodsFor } from '../src/modules/xrd/densityReport';
import { ATOMIC_WEIGHTS } from '../src/modules/xrd/atomicWeights';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const json = (path: string) => JSON.parse(read(path)) as unknown;
const factors = (json('data/reference/scattering-factors.json') as { factors: FormFactors })
  .factors;
const radii = (json('data/reference/covalent-radii.json') as { radii: Record<string, number> })
  .radii;

// Baddeleyite (ZrO2, COD 9007448), pattern simulated by GSAS-II (scripts/validation/gsas2/bonds.py).
const found = (json('tests/fixtures/cod-reference/zro2.json') as ReferenceFamilyFile).phases.find(
  (p) => p.id === 'baddeleyite',
);
if (!found?.structure) throw new Error('baddeleyite missing');
const reference = { ...found, structure: found.structure };
const rows = read('tests/fixtures/validation/zro2-bonds.xy')
  .split('\n')
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => l.trim().split(/\s+/).map(Number) as [number, number]);

function fit(structure: StoredStructure, leBail: boolean): RietveldResult {
  const result = refineRietveld({
    x: Float64Array.from(rows, (r) => r[0]),
    y: Float64Array.from(rows, (r) => r[1]),
    wavelengths: { kAlpha1: 1.5405929, kAlpha2: 1.5444274, ratio: 0.5 },
    phases: [
      {
        id: 'b',
        name: reference.name,
        crystalSystem: 'monoclinic',
        cell: reference.cell,
        peaks: reference.peaks,
        structure,
        orientation: null,
        ...(leBail && { leBail: true }),
      },
    ],
    choices: { ...DEFAULT_CHOICES, tch: true, ...(!leBail && { positions: true, biso: true }) },
    backgroundTerms: 6,
    atomicWeights: ATOMIC_WEIGHTS,
    factors,
    radii,
  });
  if (!result.ok) throw new Error(result.error);
  return result;
}

function mapsOf(result: RietveldResult, start: StoredStructure) {
  const phase = result.phases[0] as RietveldResult['phases'][number];
  const cell = cellOf(phase);
  const structure = finalStructure(start, phase);
  const list = structureFactors({
    cell,
    crystalSystem: 'monoclinic',
    structure,
    reflections: phase.reflections,
    leBail: phase.leBail,
    factors,
  });
  return { phase, cell, structure, list, ...densityMaps({ cell, structure, factors, list }) };
}

describe('Fourier transform', () => {
  it('agrees with the direct sum on a 6 × 10 × 9 grid', () => {
    const size = [6, 10, 9] as const;
    const n = 540;
    const re = Float64Array.from({ length: n }, (_, i) => Math.sin(1.7 * i * i));
    const im = Float64Array.from({ length: n }, (_, i) => Math.cos(0.3 * i * i));
    const [a, b] = [re.slice(), im.slice()];
    new Fft3(size).transform(a, b, -1);
    for (const [h, k, l] of [
      [1, 3, 2],
      [5, 9, 8],
      [0, 4, 7],
    ] as const) {
      let [x, y] = [0, 0];
      for (let i = 0; i < n; i++) {
        const [p, q, r] = [Math.floor(i / 90), Math.floor(i / 9) % 10, i % 9];
        const t = -2 * Math.PI * ((h * p) / 6 + (k * q) / 10 + (l * r) / 9);
        x += (re[i] as number) * Math.cos(t) - (im[i] as number) * Math.sin(t);
        y += (re[i] as number) * Math.sin(t) + (im[i] as number) * Math.cos(t);
      }
      const at = (h * 10 + k) * 9 + l;
      expect(a[at]).toBeCloseTo(x, 8);
      expect(b[at]).toBeCloseTo(y, 8);
    }
    expect([7, 11, 27, 121].map(fftSize)).toEqual([8, 12, 27, 125]);
  });
});

describe('Uncertainty of partitioned intensities', () => {
  const gauss = (centre: number, area: number) =>
    Float64Array.from({ length: 200 }, (_, i) => area * Math.exp(-(((i - centre) / 5) ** 2) / 2));
  it('gives an isolated reflection its counting uncertainty', () => {
    const p = { start: 0, values: gauss(100, 100) };
    const { su, isolation } = partitionQuality([p], new Float64Array(200).fill(25));
    // Least squares on a known shape p (Σp = 1): σ² = 1/Σ(p²/σ_y²); a Gaussian has Σp² = 1/(2√π s).
    expect(su[0]).toBeCloseTo(5 * Math.sqrt(2 * Math.sqrt(Math.PI) * 5), 0);
    expect(isolation[0]).toBeCloseTo(1, 10);
  });
  it('gives two coinciding reflections about their own size', () => {
    const p = { start: 0, values: gauss(100, 1000) };
    const total = p.values.reduce((s, v) => s + v, 0);
    const { su, isolation } = partitionQuality([p, p], new Float64Array(200).fill(25));
    expect((su[0] as number) / total).toBeCloseTo(Math.SQRT1_2, 2);
    expect(isolation[0]).toBeCloseTo(0.5, 10);
  });
});

describe('Structure factors, maps and files of a refined structure', () => {
  const result = fit(reference.structure, false);
  const m = mapsOf(result, reference.structure);
  const cif = refinementCif({
    name: reference.name,
    formula: reference.formula,
    spaceGroup: reference.spaceGroup,
    crystalSystem: 'monoclinic',
    structure: reference.structure,
    phase: m.phase,
    result,
    radiation: { anode: 'Cu', kAlpha1: 1.5405929, kAlpha2: { wavelength: 1.5444274, ratio: 0.5 } },
    factors,
    weights: ATOMIC_WEIGHTS,
    radii,
    bondTolerance: 0.45,
    factorsList: m.list,
    software: 'Plot Bhai',
    methods: 'λ = 1.5406 Å, χ² minimised.',
    source: 'COD 9007448',
    date: '2026-12-24',
    capillary: false,
  });

  it('observes the calculated structure factors and finds nothing in the difference map', () => {
    expect(m.list.rF).toBeLessThan(0.006);
    expect(m.maps.difference.rms).toBeLessThan(0.1);
    expect(m.peaks.every((p) => p.reading === 'weak')).toBe(true);
  });

  it('describes the maps in the methods text once they were calculated', () => {
    const done = { ...DEFAULT_RIETVELD, result: { key: '', outcome: result, methods: '' } };
    expect(densityMethodsFor(done)).toBe('');
    const density = { phaseId: 'b', map: 'difference', axis: 2, height: 0 } as const;
    expect(densityMethodsFor({ ...done, density })).toMatch(/Rietveld, 1969.*biased/);
  });

  it('integrates the calculated map to the electrons of the cell', () => {
    const mean =
      m.maps.calculated.values.reduce((s, v) => s + v, 0) / m.maps.calculated.values.length;
    expect(mean * m.phase.volume.value).toBeCloseTo(4 * (40 + 2 * 8), 0);
  });

  it('writes a CIF that its own reader opens with the same cell, atoms and formula', () => {
    expect([...cif].every((c) => c === '\n' || (c >= ' ' && c <= '~'))).toBe(true);
    expect(cif).toMatch(/_cell_length_a 5\.169\d*\(\d+\)/);
    expect(cif).toMatch(/_geom_bond_distance/);
    const back = phaseFromCif(cif, 'x.cif', factors, 'x');
    if (!back.ok) throw new Error(back.error);
    expect(back.phase.formula).toBe('ZrO2');
    expect(back.phase.cellContents).toEqual({ O: 8, Zr: 4 });
    expect(back.phase.spaceGroup.number).toBe(14);
    back.phase.structure?.atoms.forEach((atom, i) =>
      atom.x.forEach((v, k) => expect(v).toBeCloseTo(m.phase.atoms?.[i]?.x[k]?.value as number, 3)),
    );
  });

  it('writes a SHELX reflection file with fixed columns and a closing line of zeros', () => {
    const lines = shelxHkl(m.list, ['note']).split('\n');
    const end = lines.findIndex((l) => l.startsWith('   0   0   0'));
    expect(end).toBe(m.list.rows.length);
    expect(lines.slice(0, end + 1).every((l) => l.length === 28)).toBe(true);
    const first = lines[0] as string;
    expect(Number(first.slice(12, 20))).toBeCloseTo((m.list.rows[0] as { fo2: number }).fo2, 1);
  });

  it('writes the map with its cell and grid', () => {
    const lines = grdFile(m.maps.difference, m.cell, 'x').split('\n');
    const n = (lines[2] as string).trim().split(/\s+/).map(Number);
    expect(n).toEqual([...m.maps.difference.size]);
    expect(lines.slice(3).join(' ').trim().split(/\s+/)).toHaveLength(
      m.maps.difference.values.length,
    );
  });
});

describe('Difference map of a structure that lacks an atom', () => {
  it('shows the missing oxygen of ZrO2 from Le Bail intensities', { timeout: 60_000 }, () => {
    const full = reference.structure;
    const without = { ...full, atoms: full.atoms.filter((a) => a.label !== 'O2') };
    const { peaks } = mapsOf(fit(without, true), without);
    const flagged = peaks.filter((p) => p.reading === 'missing');
    expect(flagged).toHaveLength(1);
    const o2 = full.atoms.find((a) => a.label === 'O2') as (typeof full.atoms)[number];
    const at = flagged[0]?.x as [number, number, number];
    expect(shortestDistance(reference.cell, full.ops.map(parseSymop), at, o2.x)).toBeLessThan(0.05);
  });
});

describe('Sections and labels', () => {
  it('contours a cone as a circle', () => {
    const n = 40;
    const values = Float64Array.from({ length: (n + 1) ** 2 }, (_, i) =>
      Math.hypot(Math.floor(i / (n + 1)) - 20, (i % (n + 1)) - 20),
    );
    const segments = contourSegments({ nu: n, nv: n, values }, 10.3);
    expect(segments.length).toBeGreaterThan(40);
    for (const [p, q] of segments) expect(Math.hypot(p - 20, q - 20)).toBeCloseTo(10.3, 1);
  });

  it('draws an oblique plane at the true angle and reads values back at the same place', () => {
    const values = new Float32Array(8 * 8 * 8).fill(1);
    const map = {
      kind: 'observed' as const,
      size: [8, 8, 8] as const,
      values,
      min: 1,
      max: 1,
      rms: 0,
    };
    const cell = { a: 4, b: 4, c: 6, alpha: 90, beta: 90, gamma: 120 };
    const d = drawSection(map, cell, { axis: 2, height: 0.3 }, 5);
    expect(d.width).toBeCloseTo(6, 6);
    expect(d.height).toBeCloseTo(4 * Math.sin(Math.PI / 3), 6);
    expect(d.locate(...d.place(0.2, 0.7))).toEqual([expect.closeTo(0.2), expect.closeTo(0.7)]);
    expect(d.valueAt(0.99, 0.01)).toBeCloseTo(1, 6);
    expect(d.positive).toBe('');
    expect([0.013, 0.3, 7].map(niceStep)).toEqual([0.02, 0.5, 10]);
  });

  it('writes formula sums in Hill order with whole formula units', () => {
    expect(formulaSum({ Zr: 4, O: 8 })).toMatchObject({ sum: 'O2 Zr', z: 4 });
    expect(formulaSum({ Ca: 6, C: 6, O: 18 })).toMatchObject({ sum: 'C Ca O3', z: 6 });
  });
});
