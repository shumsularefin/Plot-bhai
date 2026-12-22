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
import { findAnnotations, maskOutside, whiteTopHat } from '../../core/saed/filters';
import { radialProfile } from '../../core/saed/radial';
import { findRings, measureRing, profileBackground } from '../../core/saed/rings';
import { distance } from '../../core/particles/geometry';
import { cellVolume } from '../../core/xrd/rietveld/cell';
import type { FormFactors } from '../../core/xrd/reference/powder';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import type { DecodedImage } from '../particles/decode';
import { grayOf } from '../particles/grayImage';
import { haloWindowOf, innerRadiusOf, type SaedData } from './data';

export const FACTORS = (scattering as unknown as { factors: FormFactors }).factors;

const grays = new WeakMap<DecodedImage, GrayImage>();
const topHats = new WeakMap<GrayImage, Map<number, Float32Array>>();
const masks = new WeakMap<GrayImage, Map<string, Uint8Array | undefined>>();

/** The white top-hat of the working copy for a window (pixels), computed once per window. */
function topHatOf(gray: GrayImage, window: number): Float32Array {
  const size = Math.max(3, Math.round(window) | 1);
  let byWindow = topHats.get(gray);
  if (!byWindow) {
    byWindow = new Map();
    topHats.set(gray, byWindow);
  }
  let out = byWindow.get(size);
  if (!out) {
    out = whiteTopHat(gray.data, gray.width, gray.height, size);
    byWindow.clear();
    byWindow.set(size, out);
  }
  return out;
}

/** Pixels outside burned-in annotations (undefined when there are none). */
function annotationMaskOf(
  gray: GrayImage,
  centre: { x: number; y: number },
  minSize: number,
  keepRadius: number,
): Uint8Array | undefined {
  const key = `${centre.x.toFixed(1)},${centre.y.toFixed(1)},${minSize.toFixed(0)},${keepRadius.toFixed(0)}`;
  let byKey = masks.get(gray);
  if (!byKey) {
    byKey = new Map();
    masks.set(gray, byKey);
  }
  if (!byKey.has(key)) {
    const boxes = findAnnotations(gray.data, gray.width, gray.height, centre, {
      minSize,
      keepRadius,
      ...(gray.white !== undefined && { white: gray.white }),
    });
    byKey.clear();
    byKey.set(key, boxes.length > 0 ? maskOutside(boxes, gray.width, gray.height) : undefined);
  }
  return byKey.get(key);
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

export interface Profile {
  /** Radius, original pixels. */
  r: Float64Array;
  value: Float64Array;
  background: Float64Array;
  /** value − background. */
  net: Float64Array;
}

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

/** The radial profile about the centre, in original pixels. */
export function computeProfile(
  image: DecodedImage,
  data: Pick<SaedData, 'centre' | 'profile' | 'image'>,
): Profile | null {
  if (!data.centre) return null;
  const gray = grayImageOf(image);
  const k = workScaleOf(image, gray);
  const centre = { x: data.centre.x * k, y: data.centre.y * k };
  const inner = innerRadiusOf(data);
  const source =
    (data.profile.removeHalo ?? true)
      ? { ...gray, data: topHatOf(gray, Math.max(3, haloWindowOf(data) * k)) }
      : gray;
  const mask =
    (data.profile.maskAnnotations ?? true)
      ? annotationMaskOf(
          gray,
          centre,
          Math.max(12, 0.015 * Math.min(gray.width, gray.height)),
          inner * k,
        )
      : undefined;
  const p = radialProfile(source, centre, {
    binWidth: Math.max(0.5, data.profile.binWidth * k),
    statistic: data.profile.statistic,
    minCoverage: 0.5,
    ...(mask && { mask }),
  });
  // The direct beam inside the inner radius is left out: its steep fall is not background the
  // SNIP filter can follow, and it would dwarf the rings on the plot.
  let start = 0;
  while (start < p.r.length && (p.r[start] as number) / k < inner) start++;
  const r = p.r.slice(start).map((v) => v / k);
  const value = p.value.slice(start);
  if (r.length < 5) return null;
  const step = (r[1] as number) - (r[0] as number);
  const background = profileBackground(value, data.profile.backgroundWidth / step);
  const net = value.map((v, i) => v - (background[i] as number));
  return { r, value, background, net };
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
  const { centre, profile: settings, image: info } = data;
  const profile = useMemo(
    () => computeProfile(image, { centre, profile: settings, image: info }),
    [image, centre, settings, info],
  );
  const rings = useMemo(
    () => ringsOf(data, profile),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the parts of data ringsOf reads
    [profile, data.addedRings, data.removedRings, data.exactRings, data.profile, data.image],
  );
  const scale = scaleOf(data);
  return { profile, rings, scale };
}
