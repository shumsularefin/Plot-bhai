import dispersionFile from '../../../../data/reference/anomalous-dispersion.json';
import { epitaxy, type EpitaxyResult } from '../../../core/xrd/film/epitaxy';
import {
  modelCurve,
  modelParameters,
  type FilmModel,
  type FitParameter,
  type LayerModel,
} from '../../../core/xrd/film/fit';
import {
  criticalAngle,
  fringeAnalysis,
  plateauIndex,
  type FringeAnalysis,
} from '../../../core/xrd/film/kiessig';
import { opticsPerDensity, type OpticalConstants } from '../../../core/xrd/film/optics';
import {
  correctedWidth,
  dislocationDensity,
  type RockingWidth,
} from '../../../core/xrd/film/rocking';
import { fitRegion, regionValue, type RegionFit } from '../../../core/xrd/peaks/fit';
import { ANODES, effectiveWavelengthA } from '../../../core/xrd/radiation';
import { dispersionFor, type DispersionFile } from '../../../core/xrd/rietveld/dispersion';
import type { Pattern } from '../../../core/xrd/types';
import { parseFormula } from '../../../core/thermal/formula';
import { ATOMIC_WEIGHTS } from '../atomicWeights';
import type { FilmData, LayerInput, RockingScan, XrrAxis } from './data';

const RAD = Math.PI / 180;

/** Wavelength for reflectivity, Å: Kα1, or the mean (2 Kα1 + Kα2)/3 when the beam holds both. */
export function filmWavelength({ radiation: r }: Pick<FilmData, 'radiation'>): number {
  if (r.customWavelengthA !== undefined || r.kAlpha1Only) return effectiveWavelengthA(r);
  const lines = ANODES[r.anode];
  return (lines.kAlpha1 + r.kAlpha2Ratio * lines.kAlpha2) / (1 + r.kAlpha2Ratio);
}

/** Grazing angle θ (degrees) of every point, from whatever the first column holds. */
export function thetaOf(scan: Pattern, axis: XrrAxis, wavelengthA: number): Float64Array {
  return scan.twoTheta.map((v) =>
    axis === '2theta'
      ? v / 2
      : axis === 'theta'
        ? v
        : Math.asin(Math.min(1, (v * wavelengthA) / (4 * Math.PI))) / RAD,
  );
}

/** The curve as θ and intensity in the fitted range, or null without a scan. */
export function xrrCurve(
  data: Pick<FilmData, 'xrr' | 'radiation'>,
): { theta: Float64Array; intensity: Float64Array; fromIndex: number; toIndex: number } | null {
  const { scan, axis, fromDeg, toDeg } = data.xrr;
  if (!scan) return null;
  const theta = thetaOf(scan, axis, filmWavelength(data));
  const from = fromDeg === null ? null : fromDeg / 2;
  const start =
    from === null ? plateauIndex(theta, scan.intensity) : theta.findIndex((t) => t >= from - 1e-9);
  let end = theta.length;
  if (toDeg !== null) while (end > 0 && (theta[end - 1] as number) > toDeg / 2 + 1e-9) end--;
  return {
    theta,
    intensity: scan.intensity,
    fromIndex: start < 0 ? theta.length : start,
    toIndex: end,
  };
}

/** δ and β at 1 g/cm³ for a typed formula, or a plain reason. */
export function opticsOf(
  formula: string,
  data: Pick<FilmData, 'radiation'>,
): { ok: true; optics: OpticalConstants } | { ok: false; error: string } {
  const parsed = parseFormula(formula);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const r = data.radiation;
  const optics = opticsPerDensity(
    parsed.counts,
    filmWavelength(data),
    r.customWavelengthA === undefined
      ? dispersionFor(dispersionFile as unknown as DispersionFile, r.anode)
      : undefined,
    ATOMIC_WEIGHTS,
  );
  return optics
    ? { ok: true, optics }
    : { ok: false, error: `The formula ${formula} holds an element this site has no data for.` };
}

export interface FirstEstimates {
  /** Critical angle in 2θ, degrees, or null when the plateau is not in the data. */
  criticalTwoTheta: number | null;
  fringes: FringeAnalysis | null;
}

/** Critical angle and fringe thicknesses straight from the curve. */
export function firstEstimates(data: FilmData): FirstEstimates | null {
  const curve = xrrCurve(data);
  if (!curve) return null;
  const { theta, intensity } = curve;
  const edge = criticalAngle(theta, intensity);
  const to = data.xrr.toDeg === null ? Infinity : data.xrr.toDeg / 2;
  return {
    criticalTwoTheta: edge === null ? null : 2 * edge,
    // Without a visible edge a low value is used; the refraction correction is then a little off.
    fringes: fringeAnalysis(theta, intensity, filmWavelength(data), edge ?? 0.2, to),
  };
}

/** Density (g/cm³) of a material whose critical angle is 2θ_c: δ = θ_c²/2. */
export const densityFromCritical = (twoThetaC: number, optics: OpticalConstants): number =>
  ((twoThetaC / 2) * RAD) ** 2 / 2 / optics.delta;

/** Limits of the fitted values (my own choice), as shown on screen. Å and g/cm³. */
const limits = {
  density: (v: number): [number, number] => [0.6 * v, 1.25 * v],
  thickness: (v: number): [number, number] => [0.4 * v, 1.8 * v],
  roughness: (v: number): [number, number] => [0, Math.max(30, 3 * v)],
};

/** The layer model for the fit, or the first thing that is missing. */
export function filmModel(
  data: FilmData,
): { ok: true; model: FilmModel } | { ok: false; error: string } {
  const curve = xrrCurve(data);
  if (!curve) return { ok: false, error: 'Load a reflectivity curve first.' };
  if (curve.toIndex - curve.fromIndex < 20)
    return { ok: false, error: 'Fewer than 20 points lie in the chosen range.' };
  const parameter = (
    value: number,
    free: boolean,
    range: (v: number) => [number, number],
  ): FitParameter => {
    const [min, max] = range(value);
    return free ? { value, min, max, free } : { value, min: value, max: value, free };
  };
  const layers: LayerModel[] = [];
  const inputs: [LayerInput, string, boolean][] = [
    ...data.xrr.layers.map((l, i): [LayerInput, string, boolean] => [l, `layer ${i + 1}`, false]),
    [data.xrr.substrate, 'the substrate', true],
  ];
  for (const [input, name, last] of inputs) {
    if (input.formula.trim() === '') return { ok: false, error: `Give the formula of ${name}.` };
    const optics = opticsOf(input.formula, data);
    if (!optics.ok) return { ok: false, error: `In ${name}: ${optics.error}` };
    if (!(input.density !== null && input.density > 0))
      return { ok: false, error: `Give the density of ${name}.` };
    if (!last && !(input.thickness !== null && input.thickness > 0))
      return { ok: false, error: `Give a starting thickness of ${name}.` };
    layers.push({
      perDensity: optics.optics,
      density: parameter(input.density, input.fitDensity, limits.density),
      thickness: last
        ? null
        : parameter(10 * (input.thickness as number), input.fitThickness, limits.thickness),
      roughness: parameter(10 * (input.roughness ?? 0), input.fitRoughness, limits.roughness),
    });
  }
  let top = 0;
  let low = Infinity;
  for (let i = curve.fromIndex; i < curve.toIndex; i++) {
    const v = curve.intensity[i] as number;
    top = Math.max(top, v);
    if (v > 0) low = Math.min(low, v);
  }
  if (!(top > 0)) return { ok: false, error: 'The intensities in the range are all zero.' };
  return {
    ok: true,
    model: {
      layers,
      wavelengthA: filmWavelength(data),
      scale: { value: top, min: 0.3 * top, max: 10 * top, free: true },
      background: { value: low, min: Math.min(1e-9 * top, 0.01 * low), max: 5 * low, free: true },
      beamWidth: data.xrr.beamWidth ?? 0,
      sampleLength: data.xrr.sampleLength ?? 0,
      resolution: (data.xrr.resolution ?? 0) / 2,
    },
  };
}

/** Key of the data and settings a fit was made with, to tell when it is out of date. */
export const fitKey = (data: FilmData): string => {
  const { scan } = data.xrr;
  return JSON.stringify([{ ...data.xrr, scan: scan?.id, result: null }, data.radiation]);
};

/** The stored fit when it still belongs to the settings. */
export const currentFit = (data: FilmData) =>
  data.xrr.result && data.xrr.result.key === fitKey(data) ? data.xrr.result.fit : null;

export interface FittedLayer {
  name: string;
  formula: string;
  density: Quantity;
  /** nm. */
  thickness: Quantity | null;
  roughness: Quantity;
}

export interface Quantity {
  value: number;
  /** 0 when held fixed; NaN when it ended on its limit. */
  sigma: number;
  atBound: boolean;
}

/** Fitted values per layer from the parameter list, lengths in nm. */
export function fittedLayers(
  data: FilmData,
  solution: { parameters: number[]; errors: number[]; atBound: boolean[] },
): FittedLayer[] {
  let at = 2;
  const next = (scale: number): Quantity => {
    const q = {
      value: (solution.parameters[at] as number) * scale,
      sigma: (solution.errors[at] as number) * scale,
      atBound: solution.atBound[at] as boolean,
    };
    at++;
    return q;
  };
  return [...data.xrr.layers, data.xrr.substrate].map((l, i, list) => {
    const last = i === list.length - 1;
    const density = next(1);
    const thickness = last ? null : next(0.1);
    return {
      name: last ? 'Substrate' : `Layer ${i + 1}`,
      formula: l.formula,
      density,
      thickness,
      roughness: next(0.1),
    };
  });
}

/** Model curve over the fitted range, for the typed starting values or a fit. */
export function curveFor(data: FilmData, model: FilmModel, parameters?: number[]) {
  const curve = xrrCurve(data);
  if (!curve) return null;
  const theta = curve.theta.slice(curve.fromIndex, curve.toIndex);
  const p = parameters ?? modelParameters(model).map((q) => q.value);
  return { theta, intensity: modelCurve(model, p, theta) };
}

export interface RockingResult {
  scan: RockingScan;
  fit: RegionFit | null;
  problem: string | null;
  /** Measured FWHM and centre, degrees. */
  fwhm: number;
  fwhmSigma: number;
  center: number;
  centerSigma: number;
  corrected: RockingWidth | null;
  density: { density: number; sigma: number } | null;
}

/** One rocking curve: a pseudo-Voigt fit, the width without the instrument and the density. */
export function rockingResult(scan: RockingScan, settings: FilmData['rocking']): RockingResult {
  const { twoTheta: x, intensity: y } = scan.pattern;
  const n = x.length;
  let top = 0;
  for (let i = 1; i < n; i++) if ((y[i] as number) > (y[top] as number)) top = i;
  const half = (Math.min(y[0] as number, y[n - 1] as number) + (y[top] as number)) / 2;
  let [a, b] = [top, top];
  while (a > 0 && (y[a] as number) > half) a--;
  while (b < n - 1 && (y[b] as number) > half) b++;
  const width = (x[b] as number) - (x[a] as number);
  const fit = fitRegion(
    x,
    y,
    {
      start: x[0] as number,
      end: x[n - 1] as number,
      peaks: [{ center: x[top] as number, width }],
    },
    { profile: 'pseudo-voigt', fixedEta: null, kAlpha2: null },
  );
  const peak = fit.peaks[0];
  const none = {
    scan,
    fit: null,
    fwhm: NaN,
    fwhmSigma: NaN,
    center: NaN,
    centerSigma: NaN,
    corrected: null,
    density: null,
  };
  // Share of the variation the peak explains: noise alone leaves most of it unexplained.
  const mean = y.reduce((sum, v) => sum + v, 0) / n;
  let left = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    left += ((y[i] as number) - regionValue(fit, x[i] as number)) ** 2;
    total += ((y[i] as number) - mean) ** 2;
  }
  if (!peak || !fit.uncertaintiesOk || !(peak.height > 3 * fit.noiseSd) || !(left < 0.5 * total))
    return { ...none, problem: 'No clear peak could be fitted.' };
  if (b - a < 4)
    return {
      ...none,
      problem: 'Fewer than 4 points lie across the peak. Measure with a finer step.',
    };
  if (width > 0.5 * ((x[n - 1] as number) - (x[0] as number)))
    return { ...none, problem: 'The scan is too short for the width of this peak.' };
  const corrected = correctedWidth(peak.fwhm, peak.sigma.fwhm, settings.instrument ?? 0);
  const burgers = scan.role === 'tilt' ? settings.screwA : settings.edgeA;
  return {
    scan,
    fit,
    problem: null,
    fwhm: peak.fwhm,
    fwhmSigma: peak.sigma.fwhm,
    center: peak.center,
    centerSigma: peak.sigma.center,
    corrected,
    density: corrected && burgers ? dislocationDensity(corrected, burgers) : null,
  };
}

/** The strain result from the typed peaks, a plain reason, or null when no film peak is typed. */
export function epitaxyOf(
  data: FilmData,
): { ok: true; result: EpitaxyResult } | { ok: false; error: string } | null {
  const e = data.epitaxy;
  if (e.filmTwoTheta === null) return null;
  if (e.substrateA === null || e.l === null || e.substrateTwoTheta === null || e.poisson === null)
    return {
      ok: false,
      error: 'Give the substrate parameter, l, both peak positions and Poisson’s ratio.',
    };
  const a = e.asymmetric;
  const any = [a.h, a.k, a.l, a.twoTheta].some((v) => v !== null);
  if (any && [a.h, a.k, a.l, a.twoTheta].some((v) => v === null))
    return {
      ok: false,
      error: 'Complete h, k, l and 2θ of the asymmetric reflection, or empty them.',
    };
  return epitaxy({
    wavelengthA: effectiveWavelengthA(data.radiation),
    substrateA: e.substrateA,
    l: e.l,
    substrateTwoTheta: e.substrateTwoTheta,
    filmTwoTheta: e.filmTwoTheta,
    asymmetric: any
      ? { hkl: [a.h as number, a.k as number, a.l as number], twoTheta: a.twoTheta as number }
      : null,
    poisson: e.poisson,
  });
}

/** Why step 1 is not complete, or null. */
export function uploadProblem(data: FilmData): string | null {
  if (data.method === 'xrr' && !data.xrr.scan)
    return 'Load a reflectivity curve, or press Try with example data.';
  if (data.method === 'rocking' && data.rocking.scans.length === 0)
    return 'Load a rocking curve, or press Try with example data.';
  return null;
}

/** Why step 2 is not complete, or null. */
export function setupProblem(data: FilmData): string | null {
  if (data.method === 'xrr') {
    const model = filmModel(data);
    if (!model.ok) return model.error;
    return currentFit(data) ? null : 'Press Fit the layer model first.';
  }
  if (data.method === 'epitaxy') {
    const e = epitaxyOf(data);
    if (e && !e.ok) return e.error;
    if (!e && data.epitaxy.satellites.length < 3)
      return 'Type the film and substrate peaks, or at least three satellites.';
  }
  return null;
}
