import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import scattering from '../data/reference/scattering-factors.json';
import { spotMethodsText } from '../src/core/saed/spotMethods';
import { fitSpotLattice, reduceBasis, type Vec2 } from '../src/core/saed/spotLattice';
import { searchSpots, spotAt, type Spot } from '../src/core/saed/spots';
import {
  placeSpots,
  spotPattern,
  zoneReflections,
  type SyntheticSpots,
} from '../src/core/saed/syntheticSpots';
import {
  formatAxis,
  fourIndexAxis,
  indexPattern,
  prepareZonePhase,
  primitive,
  rivals,
  zoneFamily,
  type Hkl,
  type ObservedPattern,
  type ZoneSolution,
} from '../src/core/saed/zoneAxis';
import { phaseFromCif } from '../src/core/xrd/reference/fromCif';
import type { FormFactors } from '../src/core/xrd/reference/powder';
import type { ReferencePhase } from '../src/core/xrd/reference/types';

const factors = (scattering as unknown as { factors: FormFactors }).factors;

function phaseOf(cod: string): ReferencePhase {
  const text = readFileSync(`scripts/cif-cache/${cod}.cif`, 'utf8');
  const result = phaseFromCif(text, `${cod}.cif`, factors, cod);
  if (!result.ok) throw new Error(result.error);
  return result.phase;
}
const silicon = prepareZonePhase(phaseOf('2104737'), factors);
const gold = prepareZonePhase(phaseOf('9008463'), factors);

const SIZE = 700;
const CENTRE = { cx: 352.4, cy: 344.7 };
const PER_PIXEL = 0.0032;

/** An image of a zone of silicon, with changes. */
function siliconImage(axis: Hkl, change: Partial<SyntheticSpots> = {}, strays: number[][] = []) {
  const reflections = zoneReflections(silicon, axis, 1.05, 0.4);
  return {
    data: spotPattern({
      width: SIZE,
      height: SIZE,
      ...CENTRE,
      spots: [
        ...placeSpots(reflections, { ...CENTRE, gPerPixel: PER_PIXEL }),
        ...strays.map(([x, y]) => ({ x: x as number, y: y as number, height: 80 })),
      ],
      sigma: 2.6,
      background: 140,
      backgroundRadius: 35,
      noise: 3,
      seed: 2,
      ...change,
    }),
    width: SIZE,
    height: SIZE,
  };
}

/** Search, lattice and pattern of an image about a rough centre. */
function analyse(
  image: ReturnType<typeof siliconImage>,
  gPerPixel: number | null,
  centre = { x: CENTRE.cx, y: CENTRE.cy },
) {
  const search = searchSpots(image, centre);
  const lattice = fitSpotLattice(search.spots, centre);
  if (!lattice) throw new Error('no lattice');
  const k = gPerPixel ?? 1;
  const scaled = (v: Vec2): Vec2 => [v[0] * k, v[1] * k];
  const observed: ObservedPattern = {
    a: scaled(lattice.a),
    b: scaled(lattice.b),
    spots: search.spots.map((s, i) => ({
      q: scaled([s.x - lattice.centre.x, lattice.centre.y - s.y]),
      node: lattice.spots[i] ?? null,
    })),
    calibrated: gPerPixel !== null,
  };
  return { search, lattice, observed };
}

describe('spot search', () => {
  it('finds every spot to a small fraction of a pixel, and nothing else', () => {
    const image = siliconImage([0, 1, 1]);
    const { spots } = searchSpots(image, { x: CENTRE.cx, y: CENTRE.cy });
    const drawn = placeSpots(zoneReflections(silicon, [0, 1, 1], 1.05, 0.4), {
      ...CENTRE,
      gPerPixel: PER_PIXEL,
    }).filter((s) => Math.min(s.x, s.y) > 10 && Math.max(s.x, s.y) < SIZE - 10);
    for (const s of spots) {
      const off = Math.min(...drawn.map((d) => Math.hypot(d.x - s.x, d.y - s.y)));
      expect(off).toBeLessThan(0.5);
    }
    for (const d of drawn.filter((q) => q.height > 12))
      expect(spots.some((s) => Math.hypot(d.x - s.x, d.y - s.y) < 0.5)).toBe(true);
  });

  it('leaves out a beam stop and a scale bar', () => {
    const image = siliconImage([0, 1, 1]);
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const i = y * SIZE + x;
        if (y > CENTRE.cy - 12 && Math.abs(x - CENTRE.cx) < 11) image.data[i] = 8;
        if (x > 40 && x < 170 && y > SIZE - 50 && y < SIZE - 42) image.data[i] = 255;
      }
    const { spots, mask } = searchSpots(image, { x: CENTRE.cx, y: CENTRE.cy });
    expect(mask[(SIZE - 46) * SIZE + 100]).toBe(0);
    expect(spots.some((s) => s.y > SIZE - 60 && s.x < 180)).toBe(false);
    expect(spots.some((s) => Math.abs(s.x - CENTRE.cx) < 11 && s.y > CENTRE.cy)).toBe(false);
    const { lattice, observed } = analyse(image, PER_PIXEL);
    expect(lattice.explained).toBe(spots.length);
    expect(indexPattern([silicon], observed)[0]?.family).toEqual([0, 1, 1]);
  });

  it('snaps a click to the spot under it, and keeps the place when there is none', () => {
    const image = siliconImage([0, 1, 1]);
    const { net, window, spots } = searchSpots(image, { x: CENTRE.cx, y: CENTRE.cy });
    const spot = spots[0] as Spot;
    const options = { reach: 8, window };
    const hit = spotAt(net, SIZE, SIZE, { x: spot.x + 4, y: spot.y - 3 }, options);
    expect(Math.hypot(hit.x - spot.x, hit.y - spot.y)).toBeLessThan(0.3);
    const flat = new Float32Array(SIZE * SIZE);
    expect(spotAt(flat, SIZE, SIZE, { x: 50, y: 60 }, options)).toMatchObject({ x: 50, y: 60 });
  });
});

describe('spot lattice', () => {
  it('reduces a basis to its two shortest vectors', () => {
    expect(
      reduceBasis([5, 1], [9, 2])
        .map((v) => Math.hypot(...v))
        .sort(),
    ).toEqual([1, 1]);
  });

  it('copes with stray spots and a centre several pixels off', () => {
    const image = siliconImage([0, 1, 1], {}, [
      [120, 233],
      [501, 412],
      [260, 590],
    ]);
    const { search, lattice } = analyse(image, PER_PIXEL, {
      x: CENTRE.cx + 5,
      y: CENTRE.cy - 4,
    });
    expect(lattice.centre.x).toBeCloseTo(CENTRE.cx, 0);
    expect(Math.abs(lattice.centre.y - CENTRE.cy)).toBeLessThan(0.2);
    expect(search.spots.length - lattice.explained).toBe(3);
    // [011] of a cubic F crystal: |g(111)| = √3/a, and 70.53° or its supplement between them.
    expect(lattice.lengthA * PER_PIXEL).toBeCloseTo(Math.sqrt(3) / 5.43096, 3);
    expect(Math.min(lattice.angle, 180 - lattice.angle)).toBeCloseTo(70.53, 0);
  });

  it('gives nothing for spots on one line', () => {
    const line = [-2, -1, 1, 2].map((n) => ({ x: 100 + 20 * n, y: 100 + 7 * n }));
    expect(fitSpotLattice(line as never, { x: 100, y: 100 })).toBeNull();
  });
});

describe('zone axis', () => {
  it('indexes silicon [011] and shows (200) as double diffraction', () => {
    const { observed } = analyse(siliconImage([0, 1, 1]), PER_PIXEL);
    const best = indexPattern([gold, silicon], observed)[0] as ZoneSolution;
    expect(best?.phase.id).toBe('2104737');
    expect(best?.family).toEqual([0, 1, 1]);
    expect(best?.scale).toBeCloseTo(1, 2);
    expect(best?.matched).toBe(best?.total);
    expect(best?.missing).toBe(0);
    for (const s of best.spots) {
      const sum = s.hkl.reduce((t, v, i) => t + v * (best.axis[i] as number), 0);
      expect(sum).toBe(0);
      expect(Math.abs(s.dDeviation)).toBeLessThan(1);
      expect(Math.abs(s.angleDeviation)).toBeLessThan(0.7);
    }
    const doubles = best.spots.filter((s) => s.status === 'double').map((s) => s.hkl.join());
    expect(doubles).toEqual(expect.arrayContaining(['2,0,0', '-2,0,0']));
  });

  it('reports the scale when the calibration is 4 % off, and without a calibration', () => {
    const image = siliconImage([1, 1, 2]);
    const wrong = indexPattern([silicon], analyse(image, 1.04 * PER_PIXEL).observed)[0];
    expect(wrong?.family).toEqual([1, 1, 2]);
    expect(wrong?.scale).toBeCloseTo(1.04, 2);
    const none = indexPattern([silicon], analyse(image, null).observed)[0];
    expect(none?.family).toEqual([1, 1, 2]);
    expect((none?.impliedPerPixel ?? 0) / PER_PIXEL).toBeCloseTo(1, 2);
  });

  it('says so when two phases fit equally well', () => {
    // Without a calibration, a square net fits [001] of every cubic crystal.
    const { observed } = analyse(siliconImage([0, 0, 1]), null);
    const equal = rivals(indexPattern([gold, silicon], observed));
    expect(new Set(equal.map((s) => s.phase.id))).toEqual(new Set(['9008463', '2104737']));
  });

  it('indexes by the cell and the space group alone when there are no atoms', () => {
    const { structure, ...rest } = silicon.phase;
    expect(structure).toBeDefined();
    const bare = prepareZonePhase(rest, factors);
    const best = indexPattern([bare], analyse(siliconImage([0, 1, 1]), PER_PIXEL).observed)[0];
    expect(best?.fromStructure).toBe(false);
    expect(best?.family).toEqual([0, 1, 1]);
  });

  it('names axes and their families', () => {
    expect(primitive([2, -4, 0])).toEqual([1, -2, 0]);
    expect(zoneFamily(silicon, [1, 0, -1])).toEqual([0, 1, 1]);
    // [100] of a hexagonal cell is [2 -1 -1 0].
    expect(formatAxis(fourIndexAxis([1, 0, 0]))).toBe('[2 -1 -1 0]');
  });
});

describe('methods text for spots', () => {
  const base = {
    software: 'Plot Bhai',
    synthetic: true,
    centre: { x: 1, y: 2 },
    window: 28,
    spots: 20,
    addedByHand: 1,
    removedByHand: 0,
    explained: 18,
    rms: 0.3,
    calibration: null,
    scaleTolerancePercent: 6,
    phases: [{ name: 'Silicon', formula: 'Si', source: 'COD 2104737' }],
    solution: {
      phase: 'Silicon',
      axis: '[011]',
      matched: 18,
      byDoubleDiffraction: 2,
      meanMisfit: 0.4,
      scale: 1,
      impliedPerPixel: 0.032,
      equals: ['Gold [011]'],
      otherLabels: 0,
    },
  };

  it('says what was done and what stays open', () => {
    const text = spotMethodsText(base);
    expect(text).toContain('synthetic example');
    expect(text).toContain('1 spot added by hand');
    expect(text).toContain('not calibrated');
    expect(text).toContain('zone axis [011]');
    expect(text).toContain('0.03200 nm⁻¹ per pixel');
    expect(text).toContain('double diffraction');
    expect(text).toContain('equally well and are not excluded by the pattern: Gold [011]');
    expect(text).toContain('180°');
  });

  it('claims no indexing when there is none', () => {
    const text = spotMethodsText({ ...base, phases: [], solution: null });
    expect(text).not.toContain('zone axis');
  });
});
