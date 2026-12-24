// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import scattering from '../data/reference/scattering-factors.json';
import { cameraConstant, radiusScale } from '../src/core/saed/calibration';
import { beamStopMask, coarseCentre, findCentre, fitCircle } from '../src/core/saed/centre';
import { findAnnotations, findScaleBar, maskOutside, whiteTopHat } from '../src/core/saed/filters';
import { BOHR_RADIUS_A, electronScattering, electronWavelength } from '../src/core/saed/electron';
import { calibrationCheck, electronLines, matchRings, ringLattice } from '../src/core/saed/phases';
import { preparePattern, ringProfile } from '../src/core/saed/prepare';
import { clippedRadius, radialProfile } from '../src/core/saed/radial';
import { findRings, measureRing, profileBackground } from '../src/core/saed/rings';
import { fccLines, ringPattern, type SyntheticPattern } from '../src/core/saed/synthetic';
import { phaseFromCif } from '../src/core/xrd/reference/fromCif';
import type { FormFactors } from '../src/core/xrd/reference/powder';

const factors = (scattering as unknown as { factors: FormFactors }).factors;

/** Gold, COD 9008463 (a = 4.07825 Å), read from the cached CIF as the site reads any CIF. */
function gold() {
  const read = phaseFromCif(
    readFileSync('scripts/cif-cache/9008463.cif', 'utf8'),
    'COD 9008463.cif',
    factors,
    'cod-9008463',
  );
  if (!read.ok) throw new Error(read.error);
  return read.phase;
}

describe('electron wavelength', () => {
  // Williams and Carter, Transmission Electron Microscopy (2009), Table 1.2 (nm there).
  it.each([
    [100, 0.03701],
    [200, 0.02508],
    [300, 0.01969],
  ])('%i kV gives %f Å', (kV, lambda) => {
    expect(electronWavelength(kV)).toBeCloseTo(lambda, 5);
  });
});

describe('Mott–Bethe electron scattering factors', () => {
  it('tends to the Rutherford limit Z / (8π² a₀ s²) at large s, where f_x is small', () => {
    const s2 = 1.5 ** 2;
    const rutherford = 79 / (8 * Math.PI ** 2 * BOHR_RADIUS_A * s2);
    const fe = electronScattering('Au', s2, factors);
    expect(fe).toBeLessThan(rutherford);
    expect(fe / rutherford).toBeGreaterThan(0.7);
  });

  it('falls with s and is larger for heavier atoms', () => {
    expect(electronScattering('Au', 0.1, factors)).toBeGreaterThan(
      electronScattering('Au', 0.2, factors),
    );
    expect(electronScattering('Au', 0.1, factors)).toBeGreaterThan(
      electronScattering('Al', 0.1, factors),
    );
  });
});

describe('ring lines of a phase', () => {
  it('match the face-centred cubic rule for gold from its CIF', () => {
    const { lines, fromStructure } = electronLines(gold(), factors);
    expect(fromStructure).toBe(true);
    const expected = fccLines(4.07825, 'Au', factors, 0.7);
    expect(lines.map((l) => l.d)).toHaveLength(expected.length);
    lines.forEach((line, i) => {
      const e = expected[i] as (typeof expected)[number];
      expect(line.d).toBeCloseTo(e.d, 4);
      expect(line.multiplicity).toBe(e.multiplicity);
      // Same intensities up to the CIF's displacement parameters, which fccLines leaves out.
      expect(Math.abs((line.intensity as number) - (e.intensity as number))).toBeLessThan(10);
    });
    expect(lines[0]?.hkl).toEqual([[1, 1, 1]]);
    expect(lines[0]?.intensity).toBe(100);
  });
});

describe('calibration', () => {
  it('reads a reciprocal scale bar, a pixel size and a known ring alike', () => {
    // 5 1/nm over 200 px = 0.025 1/nm per pixel = 0.0025 Å⁻¹ per pixel.
    const bar = radiusScale({ kind: 'scale-bar', lengthPx: 200, value: 5 });
    const pixel = radiusScale({ kind: 'pixel', perPixel: 0.025 });
    const ring = radiusScale({
      kind: 'ring',
      radiusPx: 1 / (2.3546 * 0.0025),
      d: 2.3546,
      label: '',
    });
    for (const s of [bar, pixel, ring]) {
      expect(s?.gPerPixel).toBeCloseTo(0.0025, 10);
      expect(s?.toRadius(s.toG(123.4))).toBeCloseTo(123.4, 9);
    }
  });

  it('uses the exact geometry for a camera length, close to R d = λ L', () => {
    const cal = { kind: 'camera' as const, cameraLengthMm: 500, kV: 200, pixelUm: 30 };
    const s = radiusScale(cal);
    if (!s) throw new Error('incomplete');
    const lambdaL = cameraConstant(cal) as number;
    expect(lambdaL).toBeCloseTo(0.02508 * 500, 2);
    // A ring at R = 6 mm (200 px): small-angle d = λL / R, exact differs by about 3(R/L)²/8.
    const r = 200;
    const approx = lambdaL / (r * 0.03);
    const exact = 1 / s.toG(r);
    const x = 6 / 500;
    expect(exact / approx - 1).toBeCloseTo((3 * x * x) / 8, 6);
    expect(s.toRadius(s.toG(r))).toBeCloseTo(r, 8);
  });

  it('is incomplete until every number is given', () => {
    expect(radiusScale({ kind: 'none' })).toBeNull();
    expect(radiusScale({ kind: 'scale-bar', lengthPx: 100, value: null })).toBeNull();
    expect(radiusScale({ kind: 'camera', cameraLengthMm: 0, kV: 200, pixelUm: 15 })).toBeNull();
  });
});

describe('circle fit', () => {
  it('recovers a circle from points on it', () => {
    const points = [0.3, 1.1, 2.0, 3.5, 4.9].map((a) => ({
      x: 101.25 + 87.5 * Math.cos(a),
      y: 77.75 + 87.5 * Math.sin(a),
    }));
    const fit = fitCircle(points);
    expect(fit?.x).toBeCloseTo(101.25, 8);
    expect(fit?.y).toBeCloseTo(77.75, 8);
    expect(fit?.r).toBeCloseTo(87.5, 8);
    expect(fitCircle(points.slice(0, 2))).toBeNull();
    expect(
      fitCircle([
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ]),
    ).toBeNull();
  });
});

/** A gold ring pattern: 600 × 560 pixels, centre off the middle, 0.004 Å⁻¹ per pixel. */
function goldPattern(overrides: Partial<SyntheticPattern> = {}): SyntheticPattern {
  const lines = fccLines(4.07825, 'Au', factors, 0.85);
  return {
    width: 600,
    height: 560,
    cx: 287.37,
    cy: 301.62,
    gPerPixel: 0.004,
    rings: lines.map((l) => ({ d: l.d, height: 1.2 * (l.intensity as number) })),
    sigma: 1.6,
    background: 400,
    backgroundRadius: 25,
    noise: 4,
    seed: 7,
    ...overrides,
  };
}

describe('centre of a ring pattern', () => {
  it('is found to a twentieth of a pixel on a synthetic gold pattern', () => {
    const p = goldPattern();
    const img = { data: ringPattern(p), width: p.width, height: p.height };
    const coarse = coarseCentre(img);
    expect(Math.abs(coarse.x - p.cx)).toBeLessThan(3);
    expect(Math.abs(coarse.y - p.cy)).toBeLessThan(3);
    const fine = findCentre(img, { rMin: 20 });
    expect(Math.abs(fine.x - p.cx)).toBeLessThan(0.05);
    expect(Math.abs(fine.y - p.cy)).toBeLessThan(0.05);
  });

  it('is still found to a few tenths of a pixel with a beam stop over one side', () => {
    const p = goldPattern();
    const data = ringPattern(p);
    // A dark bar 24 pixels wide from the centre to the right edge.
    for (let y = 0; y < p.height; y++)
      for (let x = 0; x < p.width; x++)
        if (x + 0.5 > p.cx && Math.abs(y + 0.5 - p.cy) < 12) data[y * p.width + x] = 5;
    const fine = findCentre({ data, width: p.width, height: p.height }, { rMin: 20 });
    expect(Math.abs(fine.x - p.cx)).toBeLessThan(0.3);
    expect(Math.abs(fine.y - p.cy)).toBeLessThan(0.3);
  });
});

describe('centre of a noisy pattern', () => {
  it('is not drawn to whole or half pixels', () => {
    const p = goldPattern({ noise: 25, cx: 290.27, cy: 288.77 });
    const fine = findCentre(
      { data: ringPattern(p), width: p.width, height: p.height },
      { rMin: 20 },
    );
    expect(Math.hypot(fine.x - p.cx, fine.y - p.cy)).toBeLessThan(0.1);
  });
});

describe('rings from the radial profile', () => {
  it('gives the gold d-spacings to 0.1 % and the phase that made them', () => {
    const p = goldPattern();
    const img = { data: ringPattern(p), width: p.width, height: p.height };
    const profile = radialProfile(img, { x: p.cx, y: p.cy }, { binWidth: 0.5, statistic: 'mean' });
    const bg = profileBackground(profile.value, 20);
    const net = profile.value.map((v, i) => v - (bg[i] as number));
    const rings = findRings(profile.r, net, { prominencePercent: 2, minSnr: 4, rMin: 20 });
    // Every ring that lies fully or mostly in the image (the farthest corner is at 413 px).
    const inside = p.rings.filter((r) => 1 / r.d / p.gPerPixel < 300);
    expect(rings).toHaveLength(inside.length);
    const measured = rings.map((r) => 1 / (r.radius * p.gPerPixel));
    measured.forEach((d, i) => {
      expect(Math.abs(d / (inside[i] as { d: number }).d - 1)).toBeLessThan(0.001);
    });

    const phase = gold();
    const goldMatch = matchRings(measured, electronLines(phase, factors).lines, 2);
    expect(goldMatch.explained).toBe(1);
    expect(goldMatch.missing).toHaveLength(0);
    expect(goldMatch.rings[0]?.lines[0]?.line.hkl).toEqual([[1, 1, 1]]);
    const wrong = matchRings(measured, fccLines(3.615, 'Cu', factors, 0.7), 2);
    expect(wrong.score).toBeLessThan(goldMatch.score);

    const lattice = ringLattice(phase, measured, goldMatch);
    if (!lattice.ok) throw new Error(lattice.reason);
    expect(lattice.fit.edges[0]?.a.value).toBeCloseTo(4.07825, 2);
  });

  it('stops where less than the given fraction of a ring is inside the image', () => {
    const p = goldPattern();
    const img = { data: ringPattern(p), width: p.width, height: p.height };
    const all = radialProfile(img, { x: p.cx, y: p.cy }, { binWidth: 1, statistic: 'mean' });
    const half = radialProfile(
      img,
      { x: p.cx, y: p.cy },
      { binWidth: 1, statistic: 'mean', minCoverage: 0.5 },
    );
    const last = half.r[half.r.length - 1] as number;
    // Nearest edge 258 px from the centre, farthest corner 413 px.
    expect(last).toBeGreaterThan(258);
    expect(last).toBeLessThan(330);
    expect(all.r[all.r.length - 1]).toBeGreaterThan(410);
    const n = half.count[half.count.length - 1] as number;
    expect(n / (2 * Math.PI * last)).toBeGreaterThanOrEqual(0.5);
  });

  it('with the median, ignores bright spots on a ring', () => {
    const p = goldPattern({ noise: 0 });
    const data = ringPattern(p);
    // Bright spots on one side, between the rings.
    for (let k = 0; k < 30; k++) {
      const x = Math.round(p.cx + 100 + k * 3);
      data[Math.round(p.cy) * p.width + x] = 255;
    }
    const img = { data, width: p.width, height: p.height };
    const mean = radialProfile(img, { x: p.cx, y: p.cy }, { binWidth: 1, statistic: 'mean' });
    const median = radialProfile(img, { x: p.cx, y: p.cy }, { binWidth: 1, statistic: 'median' });
    const clean = radialProfile(
      { data: ringPattern(p), width: p.width, height: p.height },
      { x: p.cx, y: p.cy },
      { binWidth: 1, statistic: 'median' },
    );
    let meanError = 0;
    let medianError = 0;
    for (let i = 0; i < mean.value.length; i++) {
      meanError = Math.max(
        meanError,
        Math.abs((mean.value[i] as number) - (clean.value[i] as number)),
      );
      medianError = Math.max(
        medianError,
        Math.abs((median.value[i] as number) - (clean.value[i] as number)),
      );
    }
    expect(medianError).toBeLessThan(meanError);
    expect(medianError).toBeLessThanOrEqual(1);
  });

  it('measures a ring added by hand at the nearest top', () => {
    const r = Float64Array.from({ length: 101 }, (_, i) => i);
    const y = r.map((v) => 50 * Math.exp(-((v - 40.3) ** 2) / (2 * 2 ** 2)));
    const ring = measureRing(r, y, 37, 5);
    expect(ring?.radius).toBeCloseTo(40.3, 1);
    expect(ring?.fwhm).toBeCloseTo(2 * Math.sqrt(2 * Math.log(2)) * 2, 0);
  });
});

/** The site's steps from a pattern to its rings, with the centre known. */
function ringsNear(
  img: { data: ArrayLike<number>; width: number; height: number; white?: number },
  centre: { x: number; y: number },
  options: { innerRadius: number; haloWindow?: number | null; beamStop?: boolean },
) {
  const ready = preparePattern(img, centre, {
    haloWindow: null,
    annotations: true,
    beamStop: true,
    ...options,
  });
  const p = ringProfile(ready, centre, { binWidth: 1, statistic: 'mean', backgroundWidth: 25 });
  if (!p) throw new Error('no profile');
  return findRings(p.r, p.net, {
    prominencePercent: 2,
    minSnr: 4,
    rMin: 0,
    recorded: p.netRecorded,
  });
}

/** The site's example: gold with a beam stop, a rod that ends just past the centre. */
function examplePattern(rings: SyntheticPattern['rings'] = [], stop = true) {
  const p = goldPattern({
    width: 800,
    height: 800,
    cx: 409.3,
    cy: 393.8,
    sigma: 2.2,
    background: 420,
    backgroundRadius: 30,
    noise: 6,
    seed: 11,
  });
  const data = ringPattern({ ...p, rings: [...rings, ...p.rings] });
  if (stop)
    for (let y = 0; y < 800; y++)
      for (let x = 0; x < 800; x++) {
        const along = (x + 0.5 - p.cx + (y + 0.5 - p.cy)) / Math.SQRT2;
        const across = (x + 0.5 - p.cx - (y + 0.5 - p.cy)) / Math.SQRT2;
        if (along > -18 && Math.abs(across) < (along < 0 ? 18 : 9)) data[y * 800 + x] = 12;
      }
  return { img: { data, width: 800, height: 800 }, centre: { x: p.cx, y: p.cy } };
}

describe('the start of the profile', () => {
  const g = (radius: number) => 1 / (radius * 0.004);

  it.each([
    ['with the halo removed', 17],
    ['as recorded', null],
  ])('shows no ring at the edge of the beam stop, %s', (_, haloWindow) => {
    for (const stop of [true, false]) {
      const { img, centre } = examplePattern([], stop);
      const rings = ringsNear(img, centre, { innerRadius: 20, haloWindow });
      expect(g(rings[0]?.radius ?? 0)).toBeCloseTo(2.355, 2);
      expect(g(rings[1]?.radius ?? 0)).toBeCloseTo(2.039, 2);
    }
  });

  it('rejects the cut-off peak even when the beam stop is left in', () => {
    const { img, centre } = examplePattern();
    const rings = ringsNear(img, centre, { innerRadius: 20, beamStop: false });
    expect(g(rings[0]?.radius ?? 0)).toBeCloseTo(2.355, 2);
  });

  it('still finds a real ring at a low angle, beside a beam stop or not', () => {
    // 6 Å at 41.7 pixels, about 15 pixels outside the clipped direct beam.
    for (const stop of [true, false])
      for (const haloWindow of [17, null]) {
        const { img, centre } = examplePattern([{ d: 6, height: 40 }], stop);
        const rings = ringsNear(img, centre, { innerRadius: 20, haloWindow });
        expect(Math.abs(g(rings[0]?.radius ?? 0) / 6 - 1)).toBeLessThan(0.02);
        expect(g(rings[1]?.radius ?? 0)).toBeCloseTo(2.355, 2);
      }
  });

  it('gives the same rings for an image deeper than 8 bits, all of it under 8 levels', () => {
    const { img, centre } = examplePattern([{ d: 6, height: 40 }]);
    const deep = { ...img, data: Float32Array.from(img.data, (v) => v / 40), white: 255 / 40 };
    const mask = beamStopMask(img, centre);
    const same = beamStopMask(deep, centre).reduce((n, v, i) => n + (v === mask[i] ? 1 : 0), 0);
    expect(mask.includes(0)).toBe(true);
    expect(same / mask.length).toBeGreaterThan(0.999);
    const radii = [img, deep].map((i) =>
      ringsNear(i, centre, { innerRadius: 20 }).map((r) => r.radius),
    );
    expect(radii[1]?.slice(0, 4)).toHaveLength(4);
    radii[1]?.slice(0, 4).forEach((r, i) => expect(r).toBeCloseTo(radii[0]?.[i] as number, 1));
  });

  it('takes no hump that the halo filter leaves between two rings for a ring', () => {
    const p: SyntheticPattern = {
      ...goldPattern(),
      width: 500,
      height: 500,
      cx: 253.4,
      cy: 246.8,
      gPerPixel: 0.005,
      rings: [
        { d: 2.355, height: 120 },
        { d: 2.039, height: 60 },
        { d: 1.442, height: 45 },
        { d: 1.23, height: 50 },
      ],
      sigma: 1.8,
      background: 380,
      backgroundRadius: 22,
      seed: 5,
    };
    const img = { data: ringPattern(p), width: 500, height: 500 };
    const rings = ringsNear(img, { x: p.cx, y: p.cy }, { innerRadius: 15, haloWindow: 11 });
    expect(rings).toHaveLength(4);
  });

  it('starts outside the clipped direct beam', () => {
    const { img, centre } = examplePattern([], false);
    // 420 / (1 + (r / 30)²) falls to 255 at 24.1 pixels.
    expect(clippedRadius(img, centre)).toBeGreaterThanOrEqual(24);
    expect(clippedRadius(img, centre)).toBeLessThanOrEqual(27);
    expect(clippedRadius({ ...img, data: new Uint8Array(800 * 800) }, centre)).toBe(0);
  });

  it('gives no width to a peak that does not fall to half on both sides', () => {
    const r = Float64Array.from({ length: 60 }, (_, i) => i);
    const y = r.map(
      (v) => 50 * Math.exp(-((v - 25) ** 2) / 18) + 40 * Math.exp(-((v - 32) ** 2) / 18),
    );
    expect(measureRing(r, y, 25)?.fwhm).toBeNull();
  });
});

describe('preparing a real pattern', () => {
  it('takes no beam stop from a pattern without one', () => {
    const p = goldPattern();
    const whole = { data: ringPattern(p), width: p.width, height: p.height };
    expect(beamStopMask(whole, { x: p.cx, y: p.cy }).includes(0)).toBe(false);
    // Strong rings on a flat, dark background: the inside of a ring is not a stop either.
    const flat = Uint8Array.from(ringPattern({ ...p, background: 0 }), (v) => v + 20);
    expect(beamStopMask({ ...whole, data: flat }, { x: p.cx, y: p.cy }).includes(0)).toBe(false);
  });

  it('masks the beam stop where the pattern around it is bright, and little else', () => {
    const p = goldPattern();
    const data = ringPattern(p);
    for (let y = 0; y < p.height; y++)
      for (let x = 0; x < p.width; x++)
        if (x + 0.5 > p.cx && Math.abs(y + 0.5 - p.cy) < 12) data[y * p.width + x] = 5;
    const mask = beamStopMask({ data, width: p.width, height: p.height }, { x: p.cx, y: p.cy });
    let stopMasked = 0;
    let stop = 0;
    let wrong = 0;
    for (let y = 0; y < p.height; y++)
      for (let x = 0; x < p.width; x++) {
        const r = Math.hypot(x + 0.5 - p.cx, y + 0.5 - p.cy);
        // Further out the synthetic background falls to the dark level, where a stop and the
        // background cannot be told apart and nothing needs masking.
        if (r < 20 || r > 80) continue;
        const inStop = x + 0.5 > p.cx && Math.abs(y + 0.5 - p.cy) < 12;
        if (inStop) {
          stop++;
          if (!mask[y * p.width + x]) stopMasked++;
        } else if (!mask[y * p.width + x]) wrong++;
      }
    expect(stopMasked / stop).toBeGreaterThan(0.9);
    expect(wrong / (p.width * p.height)).toBeLessThan(0.01);
  });

  it('removes a broad halo with the white top-hat and keeps the spots', () => {
    const w = 101;
    const h = 101;
    const data = new Float32Array(w * h);
    const spots = [
      [30, 30],
      [70, 40],
      [50, 80],
    ] as const;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = 100 * Math.exp(-((x - 50) ** 2 + (y - 50) ** 2) / (2 * 40 ** 2));
        for (const [sx, sy] of spots) v += 50 * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / 2);
        data[y * w + x] = v;
      }
    const out = whiteTopHat(data, w, h, 11);
    for (const [sx, sy] of spots) expect(out[sy * w + sx]).toBeGreaterThan(45);
    // Away from the spots only the curvature of the halo across 11 pixels is left: a few levels.
    expect(out[50 * w + 50]).toBeLessThan(3);
    expect(out[10 * w + 90]).toBeLessThan(3);
  });

  it('finds a burned-in scale bar and its label, but not spots or the direct beam', () => {
    const w = 200;
    const h = 200;
    const data = new Uint8Array(w * h);
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y <= y1; y++) data.fill(255, y * w + x0, y * w + x1 + 1);
    };
    fill(95, 95, 105, 105); // saturated direct beam at the centre
    fill(60, 40, 62, 42); // a saturated spot
    fill(20, 180, 80, 184); // the bar
    fill(90, 172, 104, 186); // a letter of the label
    fill(107, 170, 109, 173); // its superscript, too small on its own
    const boxes = findAnnotations(data, w, h, { x: 100, y: 100 }, { minSize: 12, keepRadius: 20 });
    expect(boxes).toHaveLength(3);
    const mask = maskOutside(boxes, w, h);
    expect(mask[182 * w + 50]).toBe(0);
    expect(mask[171 * w + 108]).toBe(0);
    expect(mask[41 * w + 61]).toBe(1);
    expect(mask[100 * w + 100]).toBe(1);
  });
});

describe('scale bar on the image', () => {
  it('is found end to end, ticks included, and not taken from the direct beam', () => {
    const w = 400;
    const h = 400;
    const data = new Uint8Array(w * h);
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y <= y1; y++) data.fill(255, y * w + x0, y * w + x1 + 1);
    };
    fill(150, 150, 250, 250); // a saturated direct beam, wider than the bar is long
    fill(30, 370, 129, 373); // the bar: 100 pixels, 4 rows
    fill(30, 355, 32, 373); // end ticks
    fill(127, 355, 129, 373);
    fill(140, 360, 150, 375); // a letter of its label
    const bar = findScaleBar(data, w, h, { x: 200, y: 200 });
    expect(bar).not.toBeNull();
    expect((bar?.p2.x ?? 0) - (bar?.p1.x ?? 0)).toBe(100);
    expect(bar?.p1.y).toBeCloseTo(372, 6);
  });

  it('is null when there is none', () => {
    const data = new Uint8Array(200 * 200);
    expect(findScaleBar(data, 200, 200, null)).toBeNull();
  });
});

describe('calibration check', () => {
  it('finds a scale bar that is 4 % off from the gold lines', () => {
    const lines = electronLines(gold(), factors).lines;
    const measured = lines.slice(0, 6).map((l) => l.d / 1.04);
    expect(matchRings(measured, lines, 2).explained).toBeLessThan(0.5);
    const check = calibrationCheck(measured, lines, 2);
    expect(check).not.toBeNull();
    expect(check?.factor).toBeCloseTo(1.04, 2);
    expect(check?.match.explained).toBe(1);
  });

  it('offers nothing when the calibration is already right', () => {
    const lines = electronLines(gold(), factors).lines;
    const measured = lines.slice(0, 6).map((l) => l.d);
    expect(calibrationCheck(measured, lines, 2)).toBeNull();
  });
});
