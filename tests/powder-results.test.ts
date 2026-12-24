import { describe, expect, it } from 'vitest';
import { referenceLines } from '../src/core/xrd/reference/match';
import { phaseFromCif } from '../src/core/xrd/reference/fromCif';
import {
  xrayScattering,
  type FormFactor,
  type FormFactors,
} from '../src/core/xrd/reference/powder';
import { fitPeaks } from '../src/core/xrd/peaks/fit';
import { assignmentFor } from '../src/modules/xrd/assignment';
import { DEFAULT_PEAK_STATE, initialXrdData, type XrdData } from '../src/modules/xrd/data';
import { methodsFor } from '../src/modules/xrd/methodsText';
import {
  expansionSeries,
  faultResults,
  fractionResult,
  latticeOf,
  preciseLattice,
  vegardResult,
  warrenResults,
} from '../src/modules/xrd/powderResults';
import { allTables } from '../src/modules/xrd/tables';
import scattering from '../data/reference/scattering-factors.json';

const LAMBDA = 1.540593;
const DEG = Math.PI / 180;

/** Fe in a cubic cell, body-centred or face-centred, as a CIF file would give it. */
function iron(id: string, name: string, a: number, centring: string[]) {
  const ops = ['x,y,z', 'x,z,y', 'y,x,z', 'y,z,x', 'z,x,y', 'z,y,x'].flatMap((p) =>
    Array.from({ length: 8 }, (_, s) =>
      centring.map((c) => {
        const shift = c.split(' ');
        const part = p.split(',').map((v, i) => `${(s >> i) & 1 ? '-' : ''}${v}${shift[i] || ''}`);
        return `'${part.join(',')}'`;
      }),
    ).flat(),
  );
  const cif = `data_x
_chemical_name_mineral '${name}'
_chemical_formula_sum 'Fe'
_cell_length_a ${a}
_cell_length_b ${a}
_cell_length_c ${a}
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M '${centring.length === 4 ? 'F m -3 m' : 'I m -3 m'}'
_symmetry_Int_Tables_number ${centring.length === 4 ? 225 : 229}
loop_
_symmetry_equiv_pos_as_xyz
${ops.join('\n')}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
Fe1 Fe 0 0 0 1
`;
  const result = phaseFromCif(cif, 'x.cif', scattering.factors as unknown as FormFactors, id);
  if (!result.ok) throw new Error(result.error);
  return result.phase;
}
const ferrite = iron('cif-a', 'Ferrite', 2.8664, [' ', '+1/2 +1/2 +1/2']);
const austenite = iron('cif-g', 'Austenite', 3.6, [' ', '+1/2 +1/2 ', '+1/2  +1/2', ' +1/2 +1/2']);

/** 80 % ferrite and 20 % austenite heated from 25 °C, fitted with the app's own fit. */
function session(): XrdData {
  const data = structuredClone(initialXrdData);
  data.radiation = { ...data.radiation, anode: 'Cu', kAlpha1Only: true };
  [25, 225, 425].forEach((t, k) => {
    const x = Float64Array.from({ length: 5000 }, (_, i) => 40 + i * 0.02);
    const y = new Float64Array(x.length).fill(200);
    const guesses: { center: number; width: number }[] = [];
    for (const [phase, a0, volume, expansion] of [
      [ferrite, 2.8664, 0.8, 12e-6],
      [austenite, 3.6, 0.2, 18e-6],
    ] as const) {
      // Textbook intensity |F|² LP e^(−2M)/v² without f′: reference lines hold |F|² LP in percent.
      const lines = referenceLines(phase, LAMBDA);
      const [first] = lines;
      const cells = phase === ferrite ? { v: 23.55, n: 2 } : { v: 46.656, n: 4 };
      if (!first) throw new Error('no lines');
      const s0 = Math.sin((first.twoTheta * DEG) / 2) / LAMBDA;
      const f = xrayScattering(
        (scattering.factors as unknown as FormFactors).Fe as FormFactor,
        s0 * s0,
      );
      const cos2 = Math.cos(first.twoTheta * DEG) ** 2;
      const theta = (first.twoTheta * DEG) / 2;
      const p = phase === ferrite ? 12 : 8;
      const strongest =
        (p * (cells.n * f) ** 2 * (1 + cos2)) /
        (Math.sin(theta) ** 2 * Math.cos(theta)) /
        cells.v ** 2;
      for (const l of lines) {
        const n = Math.hypot(...(l.hkl[0] as number[]));
        const half = Math.asin((LAMBDA * n) / 2 / (a0 * (1 + expansion * (t - 25))));
        const center = (2 * half) / DEG;
        if (center > 137 || center < 41) continue;
        const width = 0.25 / Math.cos(half);
        guesses.push({ center, width });
        const area = strongest * (l.intensity / first.intensity) * volume;
        for (let i = 0; i < x.length; i++) {
          const u = 4 * (((x[i] as number) - center) / width) ** 2;
          y[i] =
            (y[i] as number) + (4 * area * (0.5 / (1 + u) + 0.5 * Math.exp(-Math.LN2 * u))) / width;
        }
      }
    }
    guesses.sort((a, b) => a.center - b.center);
    const id = `p${k}`;
    data.patterns.push({
      id,
      name: `steel ${t}`,
      source: 'xy',
      twoTheta: x,
      intensity: y,
      intensityUnit: 'counts',
      unitOrigin: 'file',
      synthetic: true,
      notes: [],
    });
    const regions = fitPeaks(x, y, guesses, DEFAULT_PEAK_STATE.fitOptions);
    data.peaks[id] = {
      ...DEFAULT_PEAK_STATE,
      guesses,
      detected: true,
      fit: { regions, inputKey: 'test' },
    };
  });
  data.instrument = { ...data.instrument, source: 'constant', constantFwhm: 0.06 };
  data.material = {
    ...data.material,
    candidates: ['cif-a', 'cif-g'],
    phaseIds: ['cif-a', 'cif-g'],
    userPhases: [ferrite, austenite],
    toleranceDeg: 0.4,
  };
  return data;
}

const data = session();
const phases = data.material.userPhases;
const assignment = assignmentFor(data, 'p0', phases, false);
if (!assignment) throw new Error('no assignment');

describe('extra powder results of a session', () => {
  it('finds the volume fractions that made the intensities', () => {
    const result = fractionResult(data, 'p0', assignment);
    if (!result?.ok) throw new Error(result?.reason ?? 'none');
    // The pattern was made without f′ and displacement factors, which cancel to about 1 %.
    expect(result.fractions[1]?.fraction).toBeCloseTo(0.2, 1);
    expect(Math.abs((result.fractions[1]?.fraction ?? 0) - 0.2)).toBeLessThan(0.02);
    const ratios = result.lines.filter((l) => l.phase === ferrite).map((l) => l.intensity / l.r);
    expect(Math.max(...ratios) / Math.min(...ratios)).toBeLessThan(1.45);
    expect(result.assumedB).toEqual(['Ferrite', 'Austenite']);
  });

  it('allows for a monochromator as (1 + K cos²2θ) in place of (1 + cos²2θ)', () => {
    const optics = { monochromator: 'graphite', polarisation: 0.5, variableSlit: false } as const;
    const other = { ...data, rietveld: { ...data.rietveld, optics } };
    const [plain, mono] = [data, other].map((d) => fractionResult(d, 'p0', assignment)?.lines);
    // Graphite (002) with d = 3.355 Å.
    const k = Math.cos(2 * Math.asin(LAMBDA / 2 / 3.355)) ** 2;
    const factor = (t: number) => (1 + k * Math.cos(t * DEG) ** 2) / (1 + Math.cos(t * DEG) ** 2);
    const ratios = (mono ?? []).map((l, i) => l.r / (plain?.[i]?.r ?? NaN) / factor(l.twoTheta));
    for (const q of ratios) expect(q / (ratios[0] as number)).toBeCloseTo(1, 3);
  });

  it('gives cell, composition, sizes and no faults of the calculated pattern', () => {
    const lattice = latticeOf(assignment.phases[1] as (typeof assignment.phases)[number]);
    if (!lattice) throw new Error('no lattice');
    const precise = preciseLattice(data, lattice);
    expect(precise.outcome.ok && precise.outcome.result.fit.edges[0]?.a.value).toBeCloseTo(3.6, 4);
    expect(precise.rms['nelson-riley']).toBeLessThan(0.002);
    const powder = { vegard: { phaseId: 'cif-g', a: 3.5, b: 3.7 } };
    const mixed = vegardResult({ ...data, powder }, assignment);
    expect(mixed?.outcome?.ok && mixed.outcome.x.value).toBeCloseTo(0.5, 2);
    const warren = warrenResults(data, assignment);
    if (typeof warren === 'string') throw new Error(warren);
    expect(warren.map((w) => w.label)).toContain('(111), (222)');
    const faults = faultResults(data, assignment);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.ok && Math.abs(faults[0].result.alpha.value)).toBeLessThan(0.0005);
    const skipped = { ...data, instrument: { ...data.instrument, source: 'skip' as const } };
    expect(warrenResults(skipped, assignment)).toMatch(/needs the width of the instrument/);
  });

  it('follows the cell with temperature', () => {
    const series = expansionSeries(data, phases);
    const unnamed = { ...data, patterns: data.patterns.map((p) => ({ ...p, name: 'steel' })) };
    expect(expansionSeries(unnamed, phases)?.outcome.ok).toBe(false);
    expect(series?.points.map((p) => p.t)).toEqual([25, 225, 425]);
    expect(series?.outcome.ok && series.outcome.fit.alpha.value * 1e6).toBeCloseTo(12, 1);
  });

  it('adds only the reported results to the tables and the methods text', () => {
    const before = { tables: allTables(data, phases), text: methodsFor(data, phases) };
    expect(before.tables.some((t) => /extra-results|expansion/.test(t.name))).toBe(false);
    expect(before.text).not.toMatch(/Cohen|ASTM/);
    const reported: XrdData = {
      ...data,
      powder: {
        report: ['lattice', 'vegard', 'fractions', 'warren-averbach', 'faults', 'expansion'],
        vegard: { a: 2.86, b: 2.9, nameB: 'X' },
      },
    };
    const tables = allTables(reported, phases);
    const extra = tables.find((t) => t.name === 'steel 25-extra-results');
    for (const quantity of [
      'Ferrite a',
      'fraction x of X',
      'Volume fraction of Austenite',
      'D area',
    ])
      expect(extra?.text).toContain(quantity);
    expect(tables.at(-1)?.name).toBe('thermal-expansion');
    const text = methodsFor(reported, phases);
    for (const word of ['Nelson', 'Vegard', 'ASTM E975', 'Averbach', 'thermal expansion'])
      expect(text).toContain(word);
  });
});
