// @vitest-environment node
import { appendFileSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import polymers from '../data/reference/polymers.json';
import scattering from '../data/reference/scattering-factors.json';
import { fitSpotLattice, norm, type Vec2 } from '../src/core/saed/spotLattice';
import {
  DEFAULT_INDEXING,
  indexPattern,
  prepareZonePhase,
  rivals,
  type Hkl,
  type ZonePhase,
  type ZoneSolution,
} from '../src/core/saed/zoneAxis';
import { phaseFromCif } from '../src/core/xrd/reference/fromCif';
import type { FormFactors } from '../src/core/xrd/reference/powder';
import type { ReferencePhase } from '../src/core/xrd/reference/types';

/*
 * Zone axes and hkl of spot patterns made by pymatgen (scripts/validation/saed/spot_patterns.py):
 * its reciprocal lattice, structure factors from its atom positions and electron scattering
 * parameters, and spglib's symmetry for "the same up to symmetry". SAED_SPOTS=<file> runs the same
 * comparison on a larger file and appends a summary to <file>.txt instead of testing it.
 */

interface Case {
  axis: Hkl;
  level: number;
  /** Å⁻¹ per pixel as told to the site: off by `scale`. */
  perPixel: number;
  scale: number;
  /** x right, y down from the centre (pixels), then h, k, l; a spot that does not belong has none. */
  spots: number[][];
}
interface Fixture {
  source: string;
  phases: { source: string; system: string; formula: string; laue: string[]; cases: Case[] }[];
}

const factors = (scattering as unknown as { factors: FormFactors }).factors;
const large = process.env.SAED_SPOTS;
const fixture = JSON.parse(
  readFileSync(large ?? 'tests/fixtures/validation/saed-spots.json', 'utf8'),
) as Fixture;

function phaseOf(source: string): ReferencePhase {
  if (!/^\d+$/.test(source)) {
    const phase = (polymers as unknown as { phases: ReferencePhase[] }).phases.find(
      (p) => p.id === source,
    );
    if (!phase) throw new Error(`no polymer ${source}`);
    return phase;
  }
  const text = readFileSync(`scripts/cif-cache/${source}.cif`, 'utf8');
  const read = phaseFromCif(text, `COD ${source}.cif`, factors, `cod-${source}`);
  if (!read.ok) throw new Error(read.error);
  return read.phase;
}

const phases = fixture.phases.map((p) => ({
  ...p,
  zone: prepareZonePhase(phaseOf(p.source), factors),
  // spglib's rotations R of positions, x' = R x, row by row as "-0+" text.
  rotations: p.laue.map((text) => [...text].map((c) => '-0+'.indexOf(c) - 1)),
}));

const times = (h: readonly number[], r: readonly number[]) =>
  [0, 1, 2].map((i) =>
    [0, 1, 2].reduce((s, j) => s + (h[j] as number) * (r[3 * j + i] as number), 0),
  );
const same = (a: readonly number[], b: readonly number[]) => a.every((v, i) => v === b[i]);

/** "labels" when one operation takes every true hkl to the one found, "zone" when only the axis agrees. */
function verdict(s: ZoneSolution, c: Case, rotations: readonly number[][]) {
  const pairs = s.spots.flatMap(({ spot, hkl }) => {
    const truth = (c.spots[spot] as number[]).slice(2);
    return truth.length === 3 ? [{ truth, hkl }] : [];
  });
  const belong = c.spots.filter((q) => q.length === 5).length;
  // A spot thrown past half a cell by the noise may get its neighbour's indices: 2 % are let off.
  const labels =
    pairs.length >= 0.9 * belong &&
    rotations.some(
      (r) => pairs.filter((p) => same(times(p.truth, r), p.hkl)).length >= 0.98 * pairs.length,
    );
  if (labels) return 'labels';
  const transposed = (r: readonly number[]) =>
    [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => r[i] as number);
  return rotations.some((r) => same(times(c.axis, transposed(r)), s.axis)) ? 'zone' : null;
}

/** Runs one case and says where the true answer came. */
function outcome(
  c: Case,
  zone: ZonePhase,
  rotations: readonly number[][],
  among: readonly ZonePhase[],
  calibrated: boolean,
) {
  const spots = c.spots.map((s) => ({ x: s[0] as number, y: s[1] as number }));
  const lattice = fitSpotLattice(spots, { x: 0, y: 0 });
  if (!lattice) return 'no lattice';
  const k = calibrated ? c.perPixel : 1;
  const scaled = (v: Vec2): Vec2 => [v[0] * k, v[1] * k];
  const solutions = indexPattern(
    among,
    {
      a: scaled(lattice.a),
      b: scaled(lattice.b),
      spots: spots.map((s, i) => ({
        q: scaled([s.x - lattice.centre.x, lattice.centre.y - s.y]),
        node: lattice.spots[i] ?? null,
      })),
      calibrated,
      visible: (q) => norm(q) / k < 900,
    },
    DEFAULT_INDEXING,
  );
  const verdicts = solutions.map((s) => (s.phase === zone.phase ? verdict(s, c, rotations) : null));
  const at = verdicts.findIndex((v) => v !== null);
  if (at < 0) return 'missed';
  const equal = rivals(solutions).length;
  // The axis alone is right, and the site says the labels are not certain.
  const labels =
    verdicts[at] === 'labels'
      ? ''
      : (solutions[at] as ZoneSolution).otherLabels > 0
        ? ', labels said to be open'
        : ', LABELS WRONG';
  const place = at > 0 ? (at < equal ? 'among equals' : 'listed lower') : 'first';
  return `${place}${at === 0 && equal > 1 ? ' with equals' : ''}${labels}`;
}

function tally(among: 'own phase' | 'all phases', calibrated: boolean, every = 1) {
  const counts = new Map<string, Map<string, number>>();
  const failures: string[] = [];
  let total = 0;
  let n = 0;
  for (const p of phases)
    for (const c of p.cases) {
      if (n++ % every !== 0) continue;
      const zones = among === 'own phase' ? [p.zone] : phases.map((q) => q.zone);
      const result = outcome(c, p.zone, p.rotations, zones, calibrated);
      total++;
      for (const key of [`level ${c.level}`, `level ${c.level}, ${p.system}`]) {
        const row = counts.get(key) ?? new Map<string, number>();
        counts.set(key, row.set(result, (row.get(result) ?? 0) + 1));
      }
      if (!/^(first|among equals)/.test(result) || /WRONG/.test(result))
        failures.push(
          `${p.formula} (${p.source}) [${c.axis.join(' ')}] level ${c.level}: ${result}`,
        );
    }
  const text = [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, row]) => `${key}: ${[...row].map(([k, n]) => `${n} ${k}`).join('; ')}`);
  return { total, counts, failures, text };
}

describe('zone axes of pymatgen patterns', () => {
  if (large) {
    it('is summarised', { timeout: 600000 }, () => {
      for (const among of ['own phase', 'all phases'] as const)
        for (const calibrated of [true, false]) {
          if (among === 'all phases' && !calibrated) continue;
          const t = tally(among, calibrated);
          appendFileSync(
            `${large}.txt`,
            `== ${among}, ${calibrated ? 'calibrated' : 'not calibrated'}, ${t.total} patterns\n${t.text.join('\n')}\nfailures:\n${t.failures.join('\n')}\n\n`,
          );
        }
    });
    return;
  }

  it(
    'are found, with the hkl of every spot up to symmetry, when the phase is known',
    { timeout: 60000 },
    () => {
      const t = tally('own phase', true);
      expect(t.total).toBeGreaterThan(90);
      expect(new Set(phases.map((p) => p.system)).size).toBe(7);
      // The true zone is always the best, or among those reported as fitting equally well.
      expect(t.failures).toEqual([]);
      expect(t.text.filter((l) => /^level \d:/.test(l))).toMatchInlineSnapshot(`
      [
        "level 2: 91 first; 1 first, labels said to be open; 12 first with equals; 1 among equals",
      ]
    `);
    },
  );

  it('are found without a calibration (every third pattern)', { timeout: 60000 }, () => {
    const t = tally('own phase', false, 3);
    expect(t.failures).toEqual([]);
  });
});
