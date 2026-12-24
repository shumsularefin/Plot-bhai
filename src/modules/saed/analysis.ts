import { useMemo } from 'preact/hooks';
import scattering from '../../../data/reference/scattering-factors.json';
import { radiusScale, type RadiusScale, type SaedCalibration } from '../../core/saed/calibration';
import type { GrayImage } from '../../core/saed/centre';
import type { ElectronLine } from '../../core/saed/electron';
import {
  calibrationCheck,
  electronLines,
  matchRings,
  SAED_D_MIN,
  type CalibrationCheck,
  type PhaseMatch,
} from '../../core/saed/phases';
import { removeHotPixels } from '../../core/microscopy/levels';
import { pixelPerNm } from '../../core/microscopy/pixelSize';
import {
  measureDistortion,
  type Distortion,
  type DistortionOutcome,
} from '../../core/saed/ellipse';
import {
  preparePattern,
  ringProfile,
  type PreparedPattern,
  type PrepareOptions,
  type RingProfile,
} from '../../core/saed/prepare';
import { findRings, measureRing } from '../../core/saed/rings';
import { distance } from '../../core/particles/geometry';
import { cellVolume } from '../../core/xrd/rietveld/cell';
import type { FormFactors } from '../../core/xrd/reference/powder';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import type { DecodedImage } from '../particles/decode';
import { grayOf } from '../particles/grayImage';
import { haloWindowOf, innerRadiusOf, type SaedData } from './data';

export const FACTORS = (scattering as unknown as { factors: FormFactors }).factors;

const grays = new WeakMap<DecodedImage, GrayImage>();
const prepared = new WeakMap<GrayImage, Map<string, PreparedPattern>>();

/** The pattern ready for averaging, kept for the last few settings (each takes a moment to make). */
function preparedOf(
  gray: GrayImage,
  centre: { x: number; y: number },
  data: Pick<SaedData, 'profile' | 'image'>,
  k: number,
): PreparedPattern {
  const options: PrepareOptions = {
    haloWindow: (data.profile.removeHalo ?? true) ? Math.max(3, haloWindowOf(data) * k) : null,
    annotations: data.profile.maskAnnotations ?? true,
    beamStop: data.profile.maskBeamStop ?? true,
    innerRadius: innerRadiusOf(data) * k,
  };
  const key = JSON.stringify([centre.x.toFixed(1), centre.y.toFixed(1), options]);
  let byKey = prepared.get(gray);
  if (!byKey) {
    byKey = new Map();
    prepared.set(gray, byKey);
  }
  let out = byKey.get(key);
  if (!out) {
    out = preparePattern(gray, centre, options);
    if (byKey.size >= 3) byKey.delete(byKey.keys().next().value as string);
    byKey.set(key, out);
  }
  return out;
}

/**
 * Grey levels of the working copy, read once per decoded image: at the full depth of the camera,
 * without hot pixels, when the file has more than 8 bits per pixel, otherwise 8-bit.
 */
export function grayImageOf(image: DecodedImage): GrayImage {
  let g = grays.get(image);
  if (!g && image.levels) {
    const white = image.levels.data.reduce((top, v) => Math.max(top, v), 0);
    g = { ...removeHotPixels(image.levels), white };
    grays.set(image, g);
  }
  if (!g) {
    const { gray, width, height } = grayOf(image);
    g = { data: gray, width, height };
    grays.set(image, g);
  }
  return g;
}

/** Working copy pixels per original pixel. */
export function workScaleOf(image: DecodedImage, gray: GrayImage): number {
  return gray.width / image.width;
}

/** A radial profile and its background, with the radius in original pixels. */
export type Profile = RingProfile;

export interface Ring {
  /** Number shown to the user, from 1 at the centre outwards. */
  n: number;
  /** Original pixels. */
  radius: number;
  height: number;
  /** Original pixels. */
  fwhm: number | null;
  /** auto: found; added: clicked and snapped to the nearest peak; exact: placed or moved by hand. */
  source: 'auto' | 'added' | 'exact';
}

type ProfileInput = Pick<SaedData, 'centre' | 'profile' | 'image'> & {
  distortion?: Distortion | null;
};

/** The pattern ready for averaging, with its centre in working pixels and their scale. */
function patternOf(image: DecodedImage, data: ProfileInput) {
  if (!data.centre) return null;
  const gray = grayImageOf(image);
  const k = workScaleOf(image, gray);
  const centre = { x: data.centre.x * k, y: data.centre.y * k };
  return { k, centre, pattern: preparedOf(gray, centre, data, k) };
}

/** True when a beam stop was found in the pattern and is left out of the profile. */
export function beamStopLeftOut(image: DecodedImage, data: ProfileInput): boolean {
  return patternOf(image, data)?.pattern.beamStop ?? false;
}

/** The radial profile about the centre, in original pixels. */
export function computeProfile(image: DecodedImage, data: ProfileInput): Profile | null {
  const ready = patternOf(image, data);
  if (!ready) return null;
  const { k, centre, pattern } = ready;
  const p = ringProfile(pattern, centre, {
    binWidth: Math.max(0.5, data.profile.binWidth * k),
    statistic: data.profile.statistic,
    backgroundWidth: data.profile.backgroundWidth * k,
    distortion: data.distortion ?? null,
  });
  return p && { ...p, r: p.r.map((v) => v / k) };
}

/**
 * The elliptical distortion measured on the rings, starting from the correction already applied,
 * if any. Rings run together by a strong distortion come apart once a first estimate is undone,
 * so the measurement is repeated on the rings found then.
 */
export function measureRingDistortion(image: DecodedImage, data: SaedData): DistortionOutcome {
  const ready = patternOf(image, data);
  if (!ready) return { ok: false, reason: 'no-rings' };
  const { k, centre, pattern } = ready;
  const measure = (start: Distortion | null) => {
    const rings = ringsOf(data, computeProfile(image, { ...data, distortion: start }));
    return measureDistortion(
      pattern.image,
      centre,
      rings.map((ring) => ({
        radius: ring.radius * k,
        fwhm: ring.fwhm === null ? null : ring.fwhm * k,
      })),
      { ...(pattern.mask && { mask: pattern.mask }), start },
    );
  };
  const first = measure(data.distortion ?? null);
  if (!first.ok) return first;
  const again = first.significant ? measure({ ratio: first.ratio, azimuth: first.azimuth }) : first;
  const best = again.ok ? again : first;
  return {
    ...best,
    // Judged against what is applied, not against the first estimate.
    significant: first.significant,
    shift: { x: best.shift.x / k, y: best.shift.y / k },
    shiftError: best.shiftError / k,
  };
}

/**
 * The state with a distortion corrected (or with the correction off). A calibration on a ring keeps
 * its ring: the radius is read again, as the correction moves it a little.
 */
export function distortionPatch(
  image: DecodedImage,
  data: SaedData,
  distortion: NonNullable<SaedData['distortion']> | null,
): Partial<SaedData> {
  const cal = data.calibration;
  if (cal.kind !== 'ring' || cal.radiusPx === null) return { distortion };
  const { radiusPx } = cal;
  const closest = (rings: readonly Ring[], within: number) =>
    rings
      .filter((ring) => Math.abs(ring.radius - radiusPx) <= within)
      .sort((a, b) => Math.abs(a.radius - radiusPx) - Math.abs(b.radius - radiusPx))[0];
  const now = closest(ringsOf(data, computeProfile(image, data)), 0.01);
  const next = { ...data, distortion };
  const then = now && closest(ringsOf(next, computeProfile(image, next)), 0.02 * radiusPx);
  return then ? { distortion, calibration: { ...cal, radiusPx: then.radius } } : { distortion };
}

/** Median FWHM (original pixels) of the rings that both lists have, before and after. */
export function widthsBeforeAfter(
  before: readonly Ring[],
  after: readonly Ring[],
): { before: number; after: number; rings: number } | null {
  const pairs = after.flatMap((a) => {
    const b = before.find((o) => Math.abs(o.radius / a.radius - 1) < 0.01);
    return a.fwhm !== null && b && b.fwhm !== null ? [[b.fwhm, a.fwhm] as const] : [];
  });
  if (pairs.length === 0) return null;
  const median = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1] as number;
  return {
    before: median(pairs.map((p) => p[0])),
    after: median(pairs.map((p) => p[1])),
    rings: pairs.length,
  };
}

/** Same ring when the radii differ by less than this (original pixels) or two bins. */
const sameRing = (a: number, b: number, step: number) => Math.abs(a - b) <= Math.max(1.5, 2 * step);

/** The rings: found automatically (minus those removed) plus those added by hand, inside out. */
export function ringsOf(data: SaedData, profile: Profile | null): Ring[] {
  if (!profile || profile.r.length < 5) return [];
  const { r, net } = profile;
  const step = ((r[r.length - 1] as number) - (r[0] as number)) / (r.length - 1);
  const auto = findRings(r, net, {
    prominencePercent: data.profile.prominencePercent,
    minSnr: data.profile.minSnr,
    rMin: innerRadiusOf(data),
    recorded: profile.netRecorded,
  }).filter((ring) => !data.removedRings.some((x) => sameRing(x, ring.radius, step)));
  const list: Omit<Ring, 'n'>[] = auto.map((ring) => ({ ...ring, source: 'auto' as const }));
  for (const radius of data.addedRings) {
    const i = Math.max(0, Math.min(r.length - 1, Math.round((radius - (r[0] as number)) / step)));
    const ring = measureRing(r, net, i, 2);
    const measured = ring ?? { radius, height: net[i] as number, fwhm: null };
    if (list.some((x) => sameRing(x.radius, measured.radius, step))) continue;
    list.push({
      radius: measured.radius,
      height: measured.height,
      fwhm: measured.fwhm,
      source: 'added',
    });
  }
  for (const radius of data.exactRings ?? []) {
    const filtered = list.filter((x) => !sameRing(x.radius, radius, step));
    list.length = 0;
    list.push(...filtered);
    const i = Math.max(0, Math.min(r.length - 1, Math.round((radius - (r[0] as number)) / step)));
    list.push({ radius, height: net[i] as number, fwhm: null, source: 'exact' });
  }
  return list.sort((a, b) => a.radius - b.radius).map((ring, i) => ({ ...ring, n: i + 1 }));
}

/** The calibration with a scale bar's length taken from the bar drawn on the image. */
export function effectiveCalibration(data: SaedData): SaedCalibration {
  const cal = data.calibration;
  if (cal.kind === 'scale-bar' && data.scaleBar)
    return { ...cal, lengthPx: distance(data.scaleBar.p1, data.scaleBar.p2) };
  return cal;
}

/** True when the calibration is the reciprocal pixel size stored in the image file. */
export function pixelSizeFromFile(data: Pick<SaedData, 'calibration' | 'image'>): boolean {
  const { calibration: cal, image } = data;
  const stored = image?.pixelSize ? pixelPerNm(image.pixelSize) : null;
  return cal.kind === 'pixel' && stored !== null && cal.perPixel === stored;
}

/** The radius-to-g map, with the correction to the calibration (d × factor) when one is set. */
export function scaleOf(data: SaedData): RadiusScale | null {
  const scale = radiusScale(effectiveCalibration(data));
  const k = data.calibrationCorrection?.factor;
  if (!scale || !k || k === 1) return scale;
  return {
    toG: (r) => scale.toG(r) / k,
    toRadius: (g) => scale.toRadius(g * k),
    gPerPixel: scale.gPerPixel / k,
    wavelength: scale.wavelength,
  };
}

/** d-spacing (Å) of every ring, or null without a calibration. */
export function ringSpacings(rings: readonly Ring[], scale: RadiusScale | null): number[] | null {
  return scale ? rings.map((ring) => 1 / scale.toG(ring.radius)) : null;
}

const lineCache = new WeakMap<
  ReferencePhase,
  Map<number, { lines: ElectronLine[]; fromStructure: boolean }>
>();

/**
 * Finest line calculated for a phase (Å): below SAED_D_MIN when the rings go finer, down to 0.4 Å,
 * but not so fine that a large cell has more than about 20 000 reflections ((4/3)π V / d³).
 */
export function linesDMin(spacings: readonly number[], phase: ReferencePhase): number {
  const finest = spacings.length > 0 ? Math.min(...spacings) * 0.95 : SAED_D_MIN;
  const bound = Math.cbrt(((4 / 3) * Math.PI * cellVolume(phase.cell)) / 20000);
  return Math.max(0.4, bound, Math.min(SAED_D_MIN, Math.floor(finest * 20) / 20));
}

/** A phase's electron lines down to dMin, calculated once per phase object and dMin. */
export function phaseLines(
  phase: ReferencePhase,
  dMin = SAED_D_MIN,
): {
  lines: ElectronLine[];
  fromStructure: boolean;
} {
  let byDMin = lineCache.get(phase);
  if (!byDMin) {
    byDMin = new Map();
    lineCache.set(phase, byDMin);
  }
  let lines = byDMin.get(dMin);
  if (!lines) {
    lines = electronLines(phase, FACTORS, dMin);
    byDMin.set(dMin, lines);
  }
  return lines;
}

export interface Candidate {
  phase: ReferencePhase;
  lines: ElectronLine[];
  fromStructure: boolean;
  match: PhaseMatch;
}

/** Every candidate phase matched against the measured spacings, best first. */
export function rankCandidates(
  phases: readonly ReferencePhase[],
  spacings: readonly number[],
  tolerancePercent: number,
): Candidate[] {
  return phases
    .map((phase) => {
      const dMin = Math.min(SAED_D_MIN, linesDMin(spacings, phase));
      const { lines, fromStructure } = phaseLines(phase, dMin);
      return { phase, lines, fromStructure, match: matchRings(spacings, lines, tolerancePercent) };
    })
    .sort(
      (a, b) =>
        b.match.score - a.match.score ||
        (a.match.meanDifference ?? Infinity) - (b.match.meanDifference ?? Infinity),
    );
}

/** The calibration correction that would suit a candidate much better, if any. */
export function candidateCalibration(
  candidate: Candidate,
  spacings: readonly number[],
  tolerancePercent: number,
): CalibrationCheck | null {
  return calibrationCheck(spacings, candidate.lines, tolerancePercent);
}

/** Profile, rings and calibration of the current state, recomputed only when their inputs change. */
export function useRings(image: DecodedImage, data: SaedData) {
  const { centre, profile: settings, image: info, distortion = null } = data;
  const profile = useMemo(
    () => computeProfile(image, { centre, profile: settings, image: info, distortion }),
    [image, centre, settings, info, distortion],
  );
  const rings = useMemo(
    () => ringsOf(data, profile),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the parts of data ringsOf reads
    [profile, data.addedRings, data.removedRings, data.exactRings, data.profile, data.image],
  );
  const beamStop = useMemo(
    () => beamStopLeftOut(image, { centre, profile: settings, image: info }),
    [image, centre, settings, info],
  );
  const scale = scaleOf(data);
  return { profile, rings, scale, beamStop };
}
