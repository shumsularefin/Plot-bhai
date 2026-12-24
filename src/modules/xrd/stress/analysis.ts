import { fitRegion, type RegionFit } from '../../../core/xrd/peaks/fit';
import { ANODES, effectiveWavelengthA, type RadiationSettings } from '../../../core/xrd/radiation';
import { elasticConstants, type ElasticConstants } from '../../../core/xrd/stress/elastic';
import { correctLpa } from '../../../core/xrd/stress/lpa';
import { stressFromTilts, type StressOutcome } from '../../../core/xrd/stress/sin2psi';
import type { StressData, StressTilt } from './data';

const RAD = Math.PI / 180;

/** A tilt with its peak position and lattice spacing, or the reason it has none. */
export interface TiltResult {
  tilt: StressTilt;
  twoTheta: number;
  twoThetaSigma: number | null;
  fwhm: number | null;
  d: number;
  dSigma: number | null;
  fit: RegionFit | null;
  /** The points fitted, after the LPA correction. */
  x: Float64Array | null;
  y: Float64Array | null;
  problem: string | null;
}

type FitSettings = Pick<StressData, 'radiation' | 'mode' | 'lpa' | 'profile' | 'fromDeg' | 'toDeg'>;

const failed = (tilt: StressTilt, problem: string): TiltResult => ({
  tilt,
  twoTheta: NaN,
  twoThetaSigma: null,
  fwhm: null,
  d: NaN,
  dSigma: null,
  fit: null,
  x: null,
  y: null,
  problem,
});

/** Bragg's law for Kα1: d = λ/(2 sin θ), u(d) = d cot θ u(θ). */
function spacing(twoTheta: number, sigma: number | null, radiation: RadiationSettings) {
  const theta = (twoTheta / 2) * RAD;
  const d = effectiveWavelengthA(radiation) / (2 * Math.sin(theta));
  return { d, dSigma: sigma === null ? null : (d / Math.tan(theta)) * (sigma / 2) * RAD };
}

/** Peak position of one tilt: typed, or fitted as a single line (a Kα doublet for a tube). */
export function fitTilt(tilt: StressTilt, s: FitSettings): TiltResult {
  if (!tilt.pattern) {
    const tt = tilt.typedTwoTheta;
    if (tt === null || !(tt > 0 && tt < 180)) return failed(tilt, 'Type the peak position 2θ.');
    return {
      ...failed(tilt, ''),
      problem: null,
      twoTheta: tt,
      twoThetaSigma: tilt.typedSigma,
      ...spacing(tt, tilt.typedSigma, s.radiation),
    };
  }
  const { twoTheta, intensity } = tilt.pattern;
  const lo = s.fromDeg ?? -Infinity;
  const hi = s.toDeg ?? Infinity;
  const keep = [...twoTheta.keys()].filter(
    (i) => (twoTheta[i] as number) >= lo && (twoTheta[i] as number) <= hi,
  );
  if (keep.length < 12) return failed(tilt, 'Fewer than 12 points in the fit range.');
  const x = Float64Array.from(keep, (i) => twoTheta[i] as number);
  let y: Float64Array = Float64Array.from(keep, (i) => intensity[i] as number);
  if (s.lpa) {
    const corrected = correctLpa(x, y, tilt.psiDeg ?? 0, s.mode);
    if (!corrected)
      return failed(tilt, 'This tilt is not possible at this angle with the ω method. Check ψ.');
    y = corrected;
  }
  // Start from the highest running mean over a twentieth of the range, less the straight background.
  const half = Math.max(1, Math.round(x.length / 40));
  const n = x.length;
  const base = (i: number) =>
    (y[0] as number) + (((y[n - 1] as number) - (y[0] as number)) * i) / (n - 1);
  const smooth = Array.from(y, (_, i) => {
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half + 1);
    return y.subarray(a, b).reduce((t, v) => t + v, 0) / (b - a) - base(i);
  });
  const top = Math.max(...smooth);
  const at = smooth.indexOf(top);
  const wide = smooth.filter((v) => v > top / 2).length;
  const width = Math.max(4 * half, wide) * (((x[n - 1] as number) - (x[0] as number)) / (n - 1));
  const lines = ANODES[s.radiation.anode];
  const doublet = !s.radiation.kAlpha1Only && s.radiation.customWavelengthA === undefined;
  const fit = fitRegion(
    x,
    y,
    { start: x[0] as number, end: x[n - 1] as number, peaks: [{ center: x[at] as number, width }] },
    {
      profile: s.profile,
      fixedEta: null,
      kAlpha2: doublet
        ? { lambda1: lines.kAlpha1, lambda2: lines.kAlpha2, ratio: s.radiation.kAlpha2Ratio }
        : null,
    },
  );
  const peak = fit.peaks[0];
  if (!peak) return failed(tilt, fit.messages[0]?.text ?? 'No peak could be fitted.');
  const sigma = peak.sigma.center;
  if (!(sigma > 0) || !fit.uncertaintiesOk || !(peak.height > 3 * fit.noiseSd))
    return failed(tilt, 'No clear peak in the fit range.');
  const [first, last] = [x[0] as number, x[n - 1] as number];
  if (Math.min(peak.center - first, last - peak.center) < peak.fwhm / 2)
    return failed(tilt, 'The peak is cut off at the edge of the range. Widen the range.');
  return {
    tilt,
    twoTheta: peak.center,
    twoThetaSigma: sigma,
    fwhm: peak.fwhm,
    ...spacing(peak.center, sigma, s.radiation),
    fit,
    x,
    y,
    problem: null,
  };
}

/** All tilts, fitted and sorted by ψ. */
export function fitTilts(tilts: readonly StressTilt[], settings: FitSettings): TiltResult[] {
  return tilts
    .map((t) => fitTilt(t, settings))
    .sort((a, b) => (a.tilt.psiDeg ?? 0) - (b.tilt.psiDeg ?? 0));
}

/** S1 and ½S2 from the settings, TPa⁻¹, or null when they are missing or impossible. */
export function constantsOf(data: StressData): ElasticConstants | null {
  const c = data.constants;
  if (c.by === 'crystal') return elasticConstants(c.stiffness, data.hkl, c.model);
  return c.s1 !== null && c.halfS2 !== null && c.halfS2 > 0 ? { s1: c.s1, halfS2: c.halfS2 } : null;
}

export function stressOf(data: StressData, results: readonly TiltResult[]): StressOutcome {
  const constants = constantsOf(data);
  if (!constants)
    return { ok: false, error: 'Give the elastic constants of the reflection in the step before.' };
  return stressFromTilts(
    results
      .filter((r) => r.problem === null)
      .map((r) => ({ psiDeg: r.tilt.psiDeg as number, d: r.d, dSigma: r.dSigma })),
    constants,
    data.d0,
  );
}

/** Why step 1 is not complete, or null. */
export function tiltsProblem(data: StressData): string | null {
  if (data.tilts.length === 0) return 'Load the patterns, or press Try with example data.';
  const missing = data.tilts.filter((t) => t.psiDeg === null);
  if (missing.length > 0)
    return `Give the tilt ψ of ${missing.length === 1 ? (missing[0] as StressTilt).name : `${missing.length} patterns`}.`;
  if (data.tilts.length < 3) return 'At least 3 tilts are needed. Five or more are usual.';
  return null;
}

/** Reads rows of "ψ, 2θ" or "ψ, 2θ, σ(2θ)" in degrees; null when a line cannot be read. */
export function parseTiltTable(
  text: string,
): { psi: number; twoTheta: number; sigma: number | null }[] | null {
  const rows = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#') && !/^[^\d+-.]/.test(l));
  const out = rows.map((line) => line.split(/[\s,;]+/).map(Number));
  if (out.length === 0) return null;
  const ok = out.every(
    ([psi, tt, s]) =>
      psi !== undefined &&
      Math.abs(psi) < 90 &&
      tt !== undefined &&
      tt > 0 &&
      tt < 180 &&
      (s === undefined || s > 0),
  );
  return ok
    ? out.map(([psi, tt, s]) => ({ psi: psi as number, twoTheta: tt as number, sigma: s ?? null }))
    : null;
}

/** Normal stress with the two limits of the grain models, MPa; null when S1 and ½S2 were typed. */
export function modelSpan(
  data: StressData,
  results: readonly TiltResult[],
): { reuss: number; voigt: number } | null {
  if (data.constants.by !== 'crystal') return null;
  const [reuss, voigt] = (['reuss', 'voigt'] as const).map((model) => {
    const o = stressOf({ ...data, constants: { ...data.constants, model } }, results);
    return o.ok ? o.result.normal : NaN;
  }) as [number, number];
  return Number.isFinite(reuss) && Number.isFinite(voigt) ? { reuss, voigt } : null;
}
