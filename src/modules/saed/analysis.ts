import { useMemo } from 'preact/hooks';
import scattering from '../../../data/reference/scattering-factors.json';
import { radiusScale, type RadiusScale, type SaedCalibration } from '../../core/saed/calibration';
import type { GrayImage } from '../../core/saed/centre';
import type { ElectronLine } from '../../core/saed/electron';
import { electronLines, matchRings, type PhaseMatch } from '../../core/saed/phases';
import { radialProfile } from '../../core/saed/radial';
import { findRings, measureRing, profileBackground } from '../../core/saed/rings';
import { distance } from '../../core/particles/geometry';
import type { FormFactors } from '../../core/xrd/reference/powder';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import type { DecodedImage } from '../particles/decode';
import { grayOf } from '../particles/grayImage';
import { innerRadiusOf, type SaedData } from './data';

export const FACTORS = (scattering as unknown as { factors: FormFactors }).factors;

const grays = new WeakMap<DecodedImage, GrayImage>();

/** The working copy as 8-bit grey levels, read once per decoded image. */
export function grayImageOf(image: DecodedImage): GrayImage {
  let g = grays.get(image);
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
  source: 'auto' | 'added';
}

/** The radial profile about the centre, in original pixels. */
export function computeProfile(
  image: DecodedImage,
  data: Pick<SaedData, 'centre' | 'profile' | 'image'>,
): Profile | null {
  if (!data.centre) return null;
  const gray = grayImageOf(image);
  const k = workScaleOf(image, gray);
  const p = radialProfile(
    gray,
    { x: data.centre.x * k, y: data.centre.y * k },
    {
      binWidth: Math.max(0.5, data.profile.binWidth * k),
      statistic: data.profile.statistic,
      minCoverage: 0.5,
    },
  );
  // The direct beam inside the inner radius is left out: its steep fall is not background the
  // SNIP filter can follow, and it would dwarf the rings on the plot.
  const inner = innerRadiusOf(data);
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
  return list.sort((a, b) => a.radius - b.radius).map((ring, i) => ({ ...ring, n: i + 1 }));
}

/** The calibration with a scale bar's length taken from the bar drawn on the image. */
export function effectiveCalibration(data: SaedData): SaedCalibration {
  const cal = data.calibration;
  if (cal.kind === 'scale-bar' && data.scaleBar)
    return { ...cal, lengthPx: distance(data.scaleBar.p1, data.scaleBar.p2) };
  return cal;
}

export function scaleOf(data: SaedData): RadiusScale | null {
  return radiusScale(effectiveCalibration(data));
}

/** d-spacing (Å) of every ring, or null without a calibration. */
export function ringSpacings(rings: readonly Ring[], scale: RadiusScale | null): number[] | null {
  return scale ? rings.map((ring) => 1 / scale.toG(ring.radius)) : null;
}

const lineCache = new WeakMap<ReferencePhase, { lines: ElectronLine[]; fromStructure: boolean }>();

/** A phase's electron lines, calculated once per phase object. */
export function phaseLines(phase: ReferencePhase): {
  lines: ElectronLine[];
  fromStructure: boolean;
} {
  let lines = lineCache.get(phase);
  if (!lines) {
    lines = electronLines(phase, FACTORS);
    lineCache.set(phase, lines);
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
      const { lines, fromStructure } = phaseLines(phase);
      return { phase, lines, fromStructure, match: matchRings(spacings, lines, tolerancePercent) };
    })
    .sort(
      (a, b) =>
        b.match.score - a.match.score ||
        (a.match.meanDifference ?? Infinity) - (b.match.meanDifference ?? Infinity),
    );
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
    [profile, data.addedRings, data.removedRings, data.profile, data.image],
  );
  const scale = scaleOf(data);
  return { profile, rings, scale };
}
