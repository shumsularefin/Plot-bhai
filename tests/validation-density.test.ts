// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  dSpacing,
  expandAtoms,
  reciprocalMetric,
  type Cell,
  type FormFactors,
} from '../src/core/xrd/reference/powder';
import { parseSymop } from '../src/core/xrd/reference/symmetry';
import type { StoredAtom } from '../src/core/xrd/reference/types';
import { cellVolume } from '../src/core/xrd/rietveld/cell';
import type { Hkl } from '../src/core/xrd/rietveld/reflections';
import { fourierSynthesis } from '../src/core/xrd/structure/density';
import { complexStructureFactor, laueOrbit } from '../src/core/xrd/structure/structureFactors';

/*
 * Independent check against gemmi (scripts/validation/xrd/density_gemmi.py): amplitudes and phases
 * of every reflection, and calculated and difference maps, of two non-centrosymmetric structures
 * with anisotropic displacement parameters. gemmi expands by symmetry and transforms itself.
 */
interface Fixture {
  structures: {
    name: string;
    cell: [number, number, number, number, number, number];
    ops: string[];
    atoms: { label: string; element: string; x: Hkl; uAniso: NonNullable<StoredAtom['uAniso']> }[];
    grid: [number, number, number];
    reflections: { hkl: Hkl; f: number; phase: number; fo: number }[];
    points: [number, number, number][];
    maps: { calculated: number[]; difference: number[] };
  }[];
}
const json = (path: string) =>
  JSON.parse(readFileSync(join(process.cwd(), path), 'utf8')) as unknown;
const fixture = json('tests/fixtures/validation/density-gemmi.json') as Fixture;
const factors = (json('data/reference/scattering-factors.json') as { factors: FormFactors })
  .factors;

describe.each(fixture.structures)('gemmi: $name', (s) => {
  const [a, b, c, alpha, beta, gamma] = s.cell;
  const cell: Cell = { a, b, c, alpha, beta, gamma };
  const ops = s.ops.map(parseSymop);
  const sites = expandAtoms({
    cell,
    ops,
    atoms: s.atoms.map((atom) => ({ ...atom, occupancy: 1, uIso: null })),
  });
  const g = reciprocalMetric(cell);
  const factor = (h: Hkl) => complexStructureFactor(sites, h, dSpacing(g, ...h), factors);

  it('gives the same amplitudes and phases', () => {
    for (const r of s.reflections) {
      const [re, im] = factor(r.hkl);
      const phase = (r.phase * Math.PI) / 180;
      expect(Math.hypot(re - r.f * Math.cos(phase), im - r.f * Math.sin(phase))).toBeLessThan(
        0.002,
      );
    }
  });

  it('gives the same calculated and difference maps', () => {
    for (const kind of ['calculated', 'difference'] as const) {
      const terms = s.reflections.flatMap((r) =>
        laueOrbit(ops, r.hkl).map((h) => {
          const [re, im] = factor(h);
          const k = kind === 'calculated' ? 1 : r.f > 1e-3 ? (r.fo - r.f) / r.f : 0;
          return [h, k * re, k * im] as [Hkl, number, number];
        }),
      );
      const map = fourierSynthesis(s.grid, terms, cellVolume(cell));
      s.points.forEach(([i, j, k], q) => {
        const value = map[(i * s.grid[1] + j) * s.grid[2] + k] as number;
        expect(Math.abs(value - (s.maps[kind][q] as number))).toBeLessThan(0.002);
      });
    }
  });
});
