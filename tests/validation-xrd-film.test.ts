// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import dispersionFile from '../data/reference/anomalous-dispersion.json';
import { epitaxy, periodFromSatellites } from '../src/core/xrd/film/epitaxy';
import { fitFilm, type FilmModel } from '../src/core/xrd/film/fit';
import { criticalAngle, fringeAnalysis } from '../src/core/xrd/film/kiessig';
import { opticsPerDensity } from '../src/core/xrd/film/optics';
import { modelIntensity, parratt, type Layer } from '../src/core/xrd/film/reflectivity';
import { dispersionFor, type DispersionFile } from '../src/core/xrd/rietveld/dispersion';
import { ATOMIC_WEIGHTS } from '../src/modules/xrd/atomicWeights';

/*
 * Thin film analysis against refnx, xraylib and periodictable; the numbers are written by
 * scripts/validation/xrd/film_reference.py.
 */

interface Fixture {
  wavelength: number;
  optics: {
    formula: string;
    counts: Record<string, number>;
    density: number;
    xraylib: [number, number];
    periodictable: [number, number];
  }[];
  reflectivity: {
    theta: number[];
    stacks: { name: string; slabs: [number, number, number, number][]; R: number[] }[];
  };
  smeared: { theta: number[]; fwhm: number; R: number[] };
  fit: {
    theta: number[];
    counts: number[];
    rms: number;
    iSld: number;
    substrate: [number, number];
    parameters: Record<
      'scale' | 'bkg' | 'thickness' | 'sld' | 'roughness' | 'substrateRoughness',
      { value: number; se: number }
    >;
  };
  epitaxy: Record<
    | 'substrate'
    | 'a0'
    | 'nu'
    | 'R'
    | 'inPlane'
    | 'normal'
    | 'offset'
    | 'sub004'
    | 'film004'
    | 'film224',
    number
  >;
  satellites: { period: number; twoTheta: number[] };
}
const f = JSON.parse(
  readFileSync(new URL('./fixtures/validation/xrd-film.json', import.meta.url), 'utf-8'),
) as Fixture;
const w = f.wavelength;
/** Scattering length density in 1e-6 Å⁻² → δ or β: δ = SLD λ²/(2π). */
const optical = (sld: number) => (sld * 1e-6 * w * w) / (2 * Math.PI);
const layer = ([thickness, sld, isld, roughness]: [number, number, number, number]): Layer => ({
  thickness,
  delta: optical(sld),
  beta: optical(isld),
  roughness,
});

describe('X-ray reflectivity', () => {
  it('gives the optical constants of xraylib and periodictable', () => {
    const cu = dispersionFor(dispersionFile as unknown as DispersionFile, 'Cu');
    for (const o of f.optics) {
      const got = opticsPerDensity(o.counts, w, cu, ATOMIC_WEIGHTS);
      if (!got) throw new Error(o.formula);
      for (const other of [o.xraylib, o.periodictable]) {
        expect(Math.abs((got.delta * o.density) / other[0] - 1), o.formula).toBeLessThan(0.0075);
        // The tables themselves disagree: xraylib and periodictable differ from each other by up to
        // 0.7 % in δ (Au) and 5.1 % in β (Si). Worst here: Ni, 0.65 % in δ and 6.9 % in β.
        expect(Math.abs((got.beta * o.density) / other[1] - 1), o.formula).toBeLessThan(0.075);
      }
    }
  });

  it('matches the Parratt and Névot–Croce reflectivity of refnx', () => {
    for (const s of f.reflectivity.stacks) {
      const stack = s.slabs.slice(1).map(layer);
      f.reflectivity.theta.forEach((t, i) => {
        const ratio = parratt(t, w, stack) / (s.R[i] as number);
        expect(Math.abs(ratio - 1), `${s.name} at ${t}`).toBeLessThan(1e-6);
      });
    }
  });

  it('smears like refnx', () => {
    const stack = [layer([350, 31.2, 1.5, 6]), layer([0, 20.07, 0.458, 2])];
    const got = modelIntensity(Float64Array.from(f.smeared.theta), w, stack, {
      scale: 1,
      background: 0,
      beamWidth: 0,
      sampleLength: 0,
      resolution: f.smeared.fwhm,
    });
    got.forEach((v, i) => expect(Math.abs(v / (f.smeared.R[i] as number) - 1)).toBeLessThan(0.01));
  });

  it('fits a noisy curve to the same answer as refnx', () => {
    const p = f.fit.parameters;
    const theta = Float64Array.from(f.fit.theta);
    const counts = Float64Array.from(f.fit.counts);
    const free = (value: number, min: number, max: number) => ({ value, min, max, free: true });
    const held = (value: number) => ({ value, min: value, max: value, free: false });
    const model: FilmModel = {
      wavelengthA: w,
      scale: free(8e6, 3e6, 3e7),
      background: free(3, 0.5, 50),
      beamWidth: 0,
      sampleLength: 0,
      resolution: 0,
      layers: [
        {
          // β in refnx was fixed; here it follows the density, which the curve hardly feels.
          perDensity: { delta: optical(31.2), beta: optical(f.fit.iSld) },
          density: free(1, 0.65, 1.45),
          thickness: free(300, 250, 450),
          roughness: free(5, 0, 20),
        },
        {
          perDensity: { delta: optical(20.07), beta: optical(0.458) },
          density: held(1),
          thickness: null,
          roughness: free(2, 0, 20),
        },
      ],
    };
    const fit = fitFilm(theta, counts, model, { starts: 2, generations: 80 });
    if (!fit) throw new Error('no fit');
    const [scale, bkg, density, thickness, roughness, , substrate] = fit.parameters as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    expect(fit.rms / f.fit.rms).toBeCloseTo(1, 3);
    const near = (got: number, ref: { value: number; se: number }, part = 0.1) =>
      expect(Math.abs(got - ref.value)).toBeLessThan(part * ref.se);
    near(thickness, p.thickness);
    near(density * 31.2, p.sld, 0.3);
    near(roughness, p.roughness, 0.3);
    near(substrate, p.substrateRoughness, 0.3);
    expect(10 ** scale / p.scale.value).toBeCloseTo(1, 2);
    expect(10 ** bkg / p.bkg.value).toBeCloseTo(1, 2);
    expect((fit.errors[3] as number) / p.thickness.se).toBeCloseTo(1, 1);
    expect(fit.others).toHaveLength(0);
    // The fringes alone give the thickness to a few percent (made with 352 Å).
    const edge = criticalAngle(theta, counts) ?? 0.25;
    const fringes = fringeAnalysis(theta, counts, w, edge);
    expect(Math.abs((fringes?.peaks[0]?.thickness ?? 0) / 352 - 1)).toBeLessThan(0.05);
  });
});

describe('epitaxial films', () => {
  it('recovers the strain and relaxation of a made-up film', () => {
    const e = f.epitaxy;
    const outcome = epitaxy({
      wavelengthA: w,
      substrateA: e.substrate,
      l: 4,
      substrateTwoTheta: e.sub004,
      filmTwoTheta: e.film004,
      asymmetric: { hkl: [2, 2, 4], twoTheta: e.film224 },
      poisson: e.nu,
    });
    if (!outcome.ok) throw new Error(outcome.error);
    const r = outcome.result;
    expect(r.offset).toBeCloseTo(e.offset, 8);
    expect(r.normal).toBeCloseTo(e.normal, 8);
    expect(r.inPlane).toBeCloseTo(e.inPlane, 8);
    expect(r.relaxed).toBeCloseTo(e.a0, 8);
    expect(r.relaxation).toBeCloseTo(e.R, 6);
  });

  it('finds the period from satellites', () => {
    expect(periodFromSatellites(f.satellites.twoTheta, w)?.period).toBeCloseTo(
      f.satellites.period,
      6,
    );
    expect(periodFromSatellites([30, 31], w)).toBeNull();
  });
});
