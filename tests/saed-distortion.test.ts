// @vitest-environment node
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { findCentre, type GrayImage } from '../src/core/saed/centre';
import {
  combineDistortions,
  measureDistortion,
  ringPoint,
  roundingMap,
  roundRadius,
  type Distortion,
} from '../src/core/saed/ellipse';
import { saedMethodsText, type SaedMethodsInput } from '../src/core/saed/methods';
import { preparePattern, ringProfile } from '../src/core/saed/prepare';
import { findRings, type RingPeak } from '../src/core/saed/rings';
import { ringPattern } from '../src/core/saed/synthetic';

const CENTRE = { x: 253.4, y: 246.8 };
const G = 0.005;
const RINGS = [
  { d: 2.355, height: 120 },
  { d: 2.039, height: 60 },
  { d: 1.442, height: 45 },
  { d: 1.23, height: 50 },
  { d: 1.02, height: 25 },
];

function pattern(distortion: Distortion, noise = 4): GrayImage & { data: Uint8Array } {
  const data = ringPattern({
    width: 500,
    height: 500,
    cx: CENTRE.x,
    cy: CENTRE.y,
    gPerPixel: G,
    rings: RINGS,
    sigma: 1.8,
    background: 380,
    backgroundRadius: 22,
    noise,
    seed: 5,
    distortion,
  });
  return { data, width: 500, height: 500 };
}

/** The steps of the site, from the centre to the rings with a distortion corrected. */
function analyse(img: GrayImage, centre: { x: number; y: number }) {
  const ready = preparePattern(img, centre, {
    haloWindow: 11,
    annotations: true,
    beamStop: true,
    innerRadius: 15,
  });
  const mask = ready.mask && { mask: ready.mask };
  const rings = (distortion: Distortion | null): RingPeak[] => {
    const p = ringProfile(ready, centre, {
      binWidth: 1,
      statistic: 'mean',
      backgroundWidth: 25,
      distortion,
    });
    if (!p) throw new Error('no profile');
    return findRings(p.r, p.net, {
      prominencePercent: 2,
      minSnr: 4,
      rMin: 15,
      recorded: p.netRecorded,
    });
  };
  const measure = (start: Distortion | null = null) =>
    measureDistortion(ready.image, centre, rings(start), { start, ...mask });
  return { rings, measure };
}

/** The difference of two distortions as a ratio, whatever their directions. */
const apart = (a: Distortion, b: Distortion) =>
  combineDistortions(a, { ratio: b.ratio, azimuth: (b.azimuth + 90) % 180 }).ratio - 1;

describe('the map that makes a distorted pattern round', () => {
  const d = { ratio: 1.04, azimuth: 30 };

  it('keeps areas and turns the ellipse into a circle', () => {
    const { xx, xy, yy } = roundingMap(d);
    expect(xx * yy - xy * xy).toBeCloseTo(1, 12);
    // The long axis points 30° anticlockwise on screen, so up and to the right: y is negative.
    const a = 100 * Math.sqrt(1.04);
    const long = (30 * Math.PI) / 180;
    expect(roundRadius(d, a * Math.cos(long), -a * Math.sin(long))).toBeCloseTo(100, 9);
    const b = 100 / Math.sqrt(1.04);
    expect(roundRadius(d, b * Math.sin(long), b * Math.cos(long))).toBeCloseTo(100, 9);
    for (const angle of [0, 1, 2.5, 4]) {
      const p = ringPoint(d, 100, angle);
      expect(Math.atan2(p.y, p.x)).toBeCloseTo(Math.atan2(Math.sin(angle), Math.cos(angle)), 9);
      expect(roundRadius(d, p.x, p.y)).toBeCloseTo(100, 9);
    }
    expect(roundRadius(null, 3, 4)).toBe(5);
  });

  it('combines two distortions into the one that does the same', () => {
    const e = { ratio: 1.02, azimuth: 100 };
    const both = combineDistortions(d, e);
    const m = roundingMap(d);
    for (const [x, y] of [
      [50, 0],
      [-20, 70],
      [31, 44],
    ] as const)
      expect(roundRadius(both, x, y)).toBeCloseTo(
        roundRadius(e, m.xx * x + m.xy * y, m.xy * x + m.yy * y),
        9,
      );
    expect(combineDistortions(d, { ratio: 1.04, azimuth: 120 }).ratio).toBeCloseTo(1, 9);
  });
});

describe('measuring the distortion', () => {
  it.each([
    [1.01, 0],
    [1.02, 35],
    [1.03, 100],
    [1.03, 170],
  ])('finds a ratio of %f at %i°, and the true spacings', (ratio, azimuth) => {
    const truth = { ratio, azimuth };
    const { rings, measure } = analyse(pattern(truth), CENTRE);
    const found = measure();
    if (!found.ok) throw new Error(found.reason);
    expect(found.significant).toBe(true);
    expect(apart(found, truth)).toBeLessThan(0.0006);
    expect(found.ratioError).toBeLessThan(0.0006);
    expect(Math.hypot(found.shift.x, found.shift.y)).toBeLessThan(0.05);
    const before = rings(null);
    const after = rings(found);
    expect(after).toHaveLength(RINGS.length);
    after.forEach((ring, i) => {
      expect(Math.abs(1 / (ring.radius * G) / (RINGS[i] as { d: number }).d - 1)).toBeLessThan(
        0.0012,
      );
      // σ = 1.8 pixels: FWHM 4.24 pixels, plus a little from the one-pixel bins and the halo filter.
      if (ring.fwhm !== null) expect(ring.fwhm).toBeLessThan(5);
    });
    // The outermost ring is the one that a distortion broadens most.
    const outer = [before, after].map((list) => list[list.length - 1]?.fwhm ?? Infinity);
    expect(outer[1]).toBeLessThan((outer[0] as number) - 20 * (ratio - 1));
    // Corrected, nothing significant is left.
    const again = measure(found);
    expect(again.ok && !again.significant).toBe(true);
  });

  it('finds nothing to correct on round rings', () => {
    const found = analyse(pattern({ ratio: 1, azimuth: 0 }), CENTRE).measure();
    if (!found.ok) throw new Error(found.reason);
    expect(found.significant).toBe(false);
    expect(found.ratio - 1).toBeLessThan(0.0006);
  });

  it('tells an error of the centre from a distortion', () => {
    const truth = { ratio: 1.02, azimuth: 60 };
    const found = analyse(pattern(truth), { x: CENTRE.x + 0.8, y: CENTRE.y - 0.5 }).measure();
    if (!found.ok) throw new Error(found.reason);
    expect(apart(found, truth)).toBeLessThan(0.001);
    expect(found.shift.x).toBeCloseTo(-0.8, 1);
    expect(found.shift.y).toBeCloseTo(0.5, 1);
  });

  it('gives no answer without rings, or from half a pattern', () => {
    const img = pattern({ ratio: 1.02, azimuth: 35 });
    expect(measureDistortion(img, CENTRE, [])).toEqual({ ok: false, reason: 'no-rings' });
    // Only a wedge of 60° on either side is left.
    const mask = Uint8Array.from(img.data, (_, i) => {
      const dx = (i % 500) + 0.5 - CENTRE.x;
      const dy = Math.floor(i / 500) + 0.5 - CENTRE.y;
      return Math.abs(dy) < Math.abs(dx) * Math.tan(Math.PI / 6) ? 1 : 0;
    });
    const rings = analyse(img, CENTRE).rings(null);
    expect(measureDistortion(img, CENTRE, rings, { mask }).ok).toBe(false);
  });
});

interface Reference {
  gPerPixel: number;
  cases: {
    file: string;
    truth: { ratio: number; azimuth: number; arcs?: number };
    centre: [number, number];
    d: number[];
    python: { ratio: number; azimuth: number };
  }[];
}

// Patterns drawn, and measured in a different way, by scripts/validation/saed/ellipse.py.
describe('against an independent measurement in Python', () => {
  const folder = 'tests/fixtures/validation';
  const reference = JSON.parse(
    readFileSync(`${folder}/saed-ellipse-reference.json`, 'utf8'),
  ) as Reference;

  it.each(reference.cases.map((c) => [c.file, c] as const))('%s', (file, c) => {
    const bytes = gunzipSync(readFileSync(`${folder}/${file}`));
    const [width, height] = [520, 520];
    const img = { data: bytes.subarray(bytes.length - width * height), width, height };
    const centre = findCentre(img, { rMin: 15 });
    expect(Math.hypot(centre.x - c.centre[0], centre.y - c.centre[1])).toBeLessThan(0.15);
    const { rings, measure } = analyse(img, centre);
    const first = measure();
    if (c.truth.arcs) {
      // Four arcs per ring show the radius in two directions only.
      expect(first).toEqual({ ok: false, reason: 'gaps' });
      return;
    }
    if (!first.ok) throw new Error(first.reason);
    const found = measure(first);
    if (!found.ok) throw new Error(found.reason);
    expect(apart(found, c.truth)).toBeLessThan(0.0015);
    expect(apart(found, c.python)).toBeLessThan(0.0015);
    const measured = rings(found).map((r) => 1 / (r.radius * reference.gPerPixel));
    for (const d of c.d)
      expect(Math.min(...measured.map((m) => Math.abs(m / d - 1)))).toBeLessThan(0.0015);
  });
});

describe('methods text', () => {
  const input: SaedMethodsInput = {
    software: 'Plot Bhai',
    synthetic: false,
    centre: { x: 1, y: 2, method: 'auto', points: 0 },
    statistic: 'mean',
    binWidth: 1,
    backgroundWidth: 25,
    calibration: { kind: 'pixel', perPixel: 0.05 },
    spacings: [2.355],
    addedByHand: 0,
    tolerancePercent: 2,
    phases: [],
  };

  it('mentions the beam stop and the distortion only when they were dealt with', () => {
    const plain = saedMethodsText(input);
    expect(plain).not.toMatch(/elliptical|beam stop was left out/);
    const text = saedMethodsText({
      ...input,
      annotationsMasked: true,
      beamStopMasked: true,
      distortion: { ratio: 1.0203, ratioError: 0.0004, azimuth: 34.8, azimuthError: 0.6 },
    });
    expect(text).toMatch(/labels were left out and the beam stop was left out\./);
    expect(text).toMatch(/1\.0203 ± 0\.0004, with the long axis at 34\.8 ± 0\.6°/);
    expect(text).toMatch(/Ultramicroscopy 160 \(2016\) 140–145/);
  });
});
