import dispersionFile from '../../../../data/reference/anomalous-dispersion.json';
import { opticsPerDensity } from '../../../core/xrd/film/optics';
import { modelIntensity, type Layer } from '../../../core/xrd/film/reflectivity';
import { ANODES } from '../../../core/xrd/radiation';
import { dispersionFor, type DispersionFile } from '../../../core/xrd/rietveld/dispersion';
import { generatePattern, seededRandom } from '../../../core/xrd/synthetic';
import type { Pattern } from '../../../core/xrd/types';
import { ATOMIC_WEIGHTS } from '../atomicWeights';
import { initialFilmData, newLayer, type FilmData, type FilmMethod } from './data';

/*
 * Made-up thin film data with known answers, for the example button and the tests. None of it is
 * a measurement.
 */

/** TiO2 film on silicon: thickness and roughness in nm, density in g/cm³. */
export const EXAMPLE_XRR = {
  thickness: 32,
  density: 3.8,
  roughness: 0.7,
  substrateRoughness: 0.3,
  beamWidth: 0.1,
  sampleLength: 15,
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

export function exampleXrr(): Pattern {
  const e = EXAMPLE_XRR;
  const wavelength = ANODES.Cu.kAlpha1;
  const table = dispersionFor(dispersionFile as unknown as DispersionFile, 'Cu');
  const layer = (counts: Record<string, number>, density: number, t: number, s: number): Layer => {
    const o = opticsPerDensity(counts, wavelength, table, ATOMIC_WEIGHTS) ?? { delta: 0, beta: 0 };
    return { delta: o.delta * density, beta: o.beta * density, thickness: t, roughness: s };
  };
  const twoTheta = Float64Array.from({ length: 591 }, (_, i) => (10 + i) / 100);
  const ideal = modelIntensity(
    twoTheta.map((t) => t / 2),
    wavelength,
    [
      layer({ Ti: 1, O: 2 }, e.density, 10 * e.thickness, 10 * e.roughness),
      layer({ Si: 1 }, 2.33, 0, 10 * e.substrateRoughness),
    ],
    {
      scale: 2e6,
      background: 3,
      beamWidth: e.beamWidth,
      sampleLength: e.sampleLength,
      resolution: 0,
    },
  );
  const random = seededRandom(31);
  const counts = ideal.map((v) => {
    const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    return Math.max(0, Math.round(v + Math.sqrt(v) * normal));
  });
  return pattern('example-xrr', 'Example TiO2 on Si (synthetic)', twoTheta, counts);
}

/** Widths (FWHM, degrees) of the two example rocking curves and of the instrument. */
export const EXAMPLE_ROCKING = { tilt: 0.075, twist: 0.12, instrument: 0.01 };

function exampleRocking(id: string, name: string, center: number, fwhm: number, seed: number) {
  const data = generatePattern({
    start: Number((center - 0.6).toFixed(3)),
    end: center + 0.6,
    step: 0.004,
    peaks: [{ center, fwhm, height: 9000, eta: 0.3 }],
    background: { constant: 40, amplitude: 0, decay: 1 },
    noiseSeed: seed,
  });
  return pattern(id, name, data.twoTheta, data.intensity);
}

/** The example for one method, with settings that lead to a result. */
export function exampleData(method: FilmMethod): FilmData {
  const base: FilmData = {
    ...initialFilmData,
    method,
    radiation: { ...initialFilmData.radiation, kAlpha1Only: true },
  };
  if (method === 'xrr')
    return {
      ...base,
      xrr: {
        ...initialFilmData.xrr,
        scan: exampleXrr(),
        layers: [{ ...newLayer('layer-1', 'TiO2', 4), thickness: 30 }],
        beamWidth: EXAMPLE_XRR.beamWidth,
        sampleLength: EXAMPLE_XRR.sampleLength,
      },
    };
  if (method === 'rocking')
    return {
      ...base,
      rocking: {
        scans: [
          {
            id: 'example-002',
            role: 'tilt',
            pattern: exampleRocking(
              'example-002',
              'Example 002 (synthetic)',
              17.285,
              EXAMPLE_ROCKING.tilt,
              41,
            ),
          },
          {
            id: 'example-skew',
            role: 'twist',
            pattern: exampleRocking(
              'example-skew',
              'Example skew reflection (synthetic)',
              24.05,
              EXAMPLE_ROCKING.twist,
              42,
            ),
          },
        ],
        instrument: EXAMPLE_ROCKING.instrument,
        screwA: 5.185,
        edgeA: 3.189,
      },
    };
  // Angles of a film with a0 = 5.476 Å, 35 % relaxed, on a substrate of 5.431 Å (Cu Kα1).
  return {
    ...base,
    epitaxy: {
      substrateA: 5.431,
      l: 4,
      substrateTwoTheta: 69.142,
      filmTwoTheta: 68.172,
      asymmetric: { h: 2, k: 2, l: 4, twoTheta: 87.031 },
      poisson: 0.28,
      satellites: [],
    },
  };
}
