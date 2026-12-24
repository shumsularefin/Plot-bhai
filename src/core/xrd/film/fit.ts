import { differentialEvolution } from '../../math/differentialEvolution';
import { levenbergMarquardt } from '../../math/levenbergMarquardt';
import { seededRandom } from '../synthetic';
import type { OpticalConstants } from './optics';
import { modelIntensity, type Instrument, type Layer } from './reflectivity';

/*
 * Fit of a layer model to a reflectivity curve. The curve spans many decades, so the differences
 * of log10(intensity) are made small, as reflectivity programs usually do. The surface of the
 * misfit has many valleys (one for each fringe order), so a differential evolution search from
 * several random starts comes first and each result is then polished by Levenberg–Marquardt.
 *
 * Standard errors come from the curvature at the minimum with the scatter of the residuals. They
 * assume that the model is the right one. Other minima of nearly the same quality are returned as
 * well, because a reflectivity curve alone does not always decide between layer models.
 */

export interface FitParameter {
  value: number;
  min: number;
  max: number;
  free: boolean;
}

/** One layer of the model; the last one is the substrate and has no thickness. */
export interface LayerModel {
  /** δ and β at 1 g/cm³. */
  perDensity: OpticalConstants;
  /** g/cm³. */
  density: FitParameter;
  /** Å. */
  thickness: FitParameter | null;
  roughness: FitParameter;
}

export interface FilmModel {
  layers: LayerModel[];
  wavelengthA: number;
  /** log10 of the direct-beam intensity and of the background are fitted. */
  scale: FitParameter;
  background: FitParameter;
  beamWidth: number;
  sampleLength: number;
  resolution: number;
}

export interface FilmSolution {
  /** In the order scale, background, then density, thickness (not for the substrate), roughness. */
  parameters: number[];
  errors: number[];
  atBound: boolean[];
  /** Root mean square difference of log10(intensity). */
  rms: number;
}

export interface FilmFit extends FilmSolution {
  /** Other minima whose misfit is within 15 % of the best one. */
  others: FilmSolution[];
  covarianceOk: boolean;
  points: number;
}

/** Largest number of points used in the search; the polish uses up to POLISH_POINTS. */
const SEARCH_POINTS = 250;
const POLISH_POINTS = 1500;
/** An alternative within this factor of the best misfit is reported (my own choice). */
const SIMILAR = 1.15;

/** The model parameters as one list; the scale and background as log10. */
export function modelParameters(model: FilmModel): FitParameter[] {
  const log = (p: FitParameter): FitParameter => ({
    value: Math.log10(Math.max(p.value, 1e-30)),
    min: Math.log10(Math.max(p.min, 1e-30)),
    max: Math.log10(Math.max(p.max, 1e-30)),
    free: p.free,
  });
  return [
    log(model.scale),
    log(model.background),
    ...model.layers.flatMap((l) => [l.density, ...(l.thickness ? [l.thickness] : []), l.roughness]),
  ];
}

/** The layer stack and instrument for a parameter list. */
export function unpack(
  model: FilmModel,
  p: ArrayLike<number>,
): { stack: Layer[]; instrument: Instrument } {
  let at = 2;
  const stack = model.layers.map((l) => {
    const density = p[at++] as number;
    const thickness = l.thickness ? (p[at++] as number) : 0;
    const roughness = p[at++] as number;
    return {
      delta: l.perDensity.delta * density,
      beta: l.perDensity.beta * density,
      thickness,
      roughness,
    };
  });
  return {
    stack,
    instrument: {
      scale: 10 ** (p[0] as number),
      background: 10 ** (p[1] as number),
      beamWidth: model.beamWidth,
      sampleLength: model.sampleLength,
      resolution: model.resolution,
    },
  };
}

export function modelCurve(
  model: FilmModel,
  p: ArrayLike<number>,
  theta: Float64Array,
): Float64Array {
  const { stack, instrument } = unpack(model, p);
  return modelIntensity(theta, model.wavelengthA, stack, instrument);
}

/** Fits the free parameters. Returns null when fewer usable points than parameters remain. */
export function fitFilm(
  theta: Float64Array,
  intensity: Float64Array,
  model: FilmModel,
  options: { starts?: number; generations?: number; onProgress?: (fraction: number) => void } = {},
): FilmFit | null {
  const starts = options.starts ?? 3;
  const generations = options.generations ?? 120;
  const keep = [...theta.keys()].filter(
    (i) => (theta[i] as number) > 0 && (intensity[i] as number) > 0,
  );
  const all = modelParameters(model);
  const free = all.flatMap((p, j) => (p.free && p.max > p.min ? [j] : []));
  if (keep.length < Math.max(20, 3 * free.length)) return null;
  const pick = (limit: number) => {
    const stride = Math.ceil(keep.length / limit);
    const chosen = keep.filter((_, i) => i % stride === 0);
    return {
      theta: Float64Array.from(chosen, (i) => theta[i] as number),
      y: Float64Array.from(chosen, (i) => Math.log10(intensity[i] as number)),
    };
  };
  const base = all.map((p) => p.value);
  const full = (q: ArrayLike<number>) => {
    const p = base.slice();
    free.forEach((j, i) => (p[j] = q[i] as number));
    return p;
  };
  const curve = (q: ArrayLike<number>, x: Float64Array) =>
    modelCurve(model, full(q), x).map((v) => Math.log10(Math.max(v, 1e-300)));
  const coarse = pick(SEARCH_POINTS);
  const cost = (q: Float64Array) => {
    const m = curve(q, coarse.theta);
    let s = 0;
    // The search uses absolute differences: a few points off the model do not steer it.
    for (let i = 0; i < m.length; i++) s += Math.abs((m[i] as number) - (coarse.y[i] as number));
    return s / m.length;
  };
  const lower = free.map((j) => (all[j] as FitParameter).min);
  const upper = free.map((j) => (all[j] as FitParameter).max);
  const fine = pick(POLISH_POINTS);

  const polish = (q0: ArrayLike<number>) => {
    const result = levenbergMarquardt({
      y: fine.y,
      initial: Float64Array.from(q0),
      lower: Float64Array.from(lower),
      upper: Float64Array.from(upper),
      free: free.map(() => true),
      maxIterations: 40,
      evaluate: (q, out, jacobian) => {
        out.set(curve(q, fine.theta));
        if (!jacobian) return;
        const m = q.length;
        for (let j = 0; j < m; j++) {
          const h = 1e-5 * ((upper[j] as number) - (lower[j] as number));
          const step = q.slice();
          const forward = (q[j] as number) + h <= (upper[j] as number);
          step[j] = (q[j] as number) + (forward ? h : -h);
          const moved = curve(step, fine.theta);
          const inverse = 1 / (forward ? h : -h);
          for (let i = 0; i < moved.length; i++)
            jacobian[i * m + j] = ((moved[i] as number) - (out[i] as number)) * inverse;
        }
      },
    });
    const errors = base.map(() => 0);
    const atBound = base.map(() => false);
    free.forEach((j, i) => {
      errors[j] = result.standardErrors[i] as number;
      atBound[j] = result.atBound[i] as boolean;
    });
    return {
      parameters: full(result.parameters),
      errors,
      atBound,
      rms: Math.sqrt(result.ssr / fine.y.length),
      covarianceOk: result.covarianceOk,
    };
  };

  const solutions = [polish(free.map((j) => base[j] as number))];
  if (free.length > 0)
    for (let s = 0; s < starts; s++) {
      const found = differentialEvolution(cost, lower, upper, {
        random: seededRandom(1 + s),
        population: Math.min(90, Math.max(30, 10 * free.length)),
        generations,
        ...(s === 0 && { start: free.map((j) => base[j] as number) }),
        onGeneration: (g) => {
          options.onProgress?.((s + g / generations) / starts);
          return true;
        },
      });
      solutions.push(polish(found.parameters));
    }
  solutions.sort((a, b) => a.rms - b.rms);
  const best = solutions[0] as (typeof solutions)[number];
  const different = (a: FilmSolution, b: FilmSolution) =>
    free.some((j) => {
      const tolerance = Math.max(
        0.02 * Math.abs(b.parameters[j] as number),
        4 * (b.errors[j] || 0),
        0.02 * ((all[j] as FitParameter).max - (all[j] as FitParameter).min),
      );
      return Math.abs((a.parameters[j] as number) - (b.parameters[j] as number)) > tolerance;
    });
  const others: FilmSolution[] = [];
  for (const s of solutions.slice(1))
    if (s.rms <= SIMILAR * best.rms && [best, ...others].every((o) => different(s, o)))
      others.push(s);
  return { ...best, others, points: fine.y.length };
}
