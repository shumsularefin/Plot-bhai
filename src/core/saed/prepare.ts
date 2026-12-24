/*
 * From a pattern to the profile its rings are found in: which pixels are left out, whether the
 * diffuse halo is removed, where the profile starts, and its background.
 *
 * The beam stop and burned-in labels are not part of the pattern. The stop hides a share of each
 * circle that falls quickly with the radius (all of the smallest circles, a few per cent of the
 * larger ones), so an average that includes it rises steeply outwards near the centre and then
 * follows the fall of the background: a peak where there is no ring. The same happens where the
 * direct beam is clipped at the largest grey level. Both are left out here, and out of the search
 * for the centre (centre.ts).
 *
 * The halo filter (white top-hat, filters.ts) leaves a pedestal of noise that dips on both sides of
 * a strong ring, so that a low hump can remain between two rings. A plain average cannot make one.
 * With the filter on, the profile without it is therefore kept as well, for findRings to check.
 */

import { beamStopMask, type CentrePoint, type GrayImage } from './centre';
import { fillFromCircle, findAnnotations, maskOutside, whiteTopHat } from './filters';
import type { Distortion } from './ellipse';
import { clippedRadius, radialProfile, type RadialStatistic } from './radial';
import { profileBackground } from './rings';

export interface PrepareOptions {
  /** Window of the white top-hat (pixels), or null to keep the diffuse halo. */
  haloWindow: number | null;
  /** Leave out burned-in scale bars and labels. */
  annotations: boolean;
  /** Leave out the beam stop. */
  beamStop: boolean;
  /** Radius (pixels) that holds the direct beam: nothing inside it is an annotation. */
  innerRadius: number;
}

export interface PreparedPattern {
  /** The grey levels to average. */
  image: GrayImage;
  /** The grey levels as recorded, when the halo was removed from `image`. */
  recorded?: GrayImage;
  /** 1 for pixels to use, 0 for pixels left out; absent when all are used. */
  mask?: Uint8Array;
  /** A beam stop was found and left out. */
  beamStop: boolean;
  /** The profile starts here: the inner radius, or outside the clipped direct beam (pixels). */
  start: number;
}

export function preparePattern(
  img: GrayImage,
  centre: CentrePoint,
  options: PrepareOptions,
): PreparedPattern {
  const { width, height } = img;
  let mask: Uint8Array | undefined;
  let beamStop = false;
  if (options.beamStop) {
    const found = beamStopMask(img, centre);
    beamStop = found.includes(0);
    if (beamStop) mask = found;
  }
  if (options.annotations) {
    const boxes = findAnnotations(img.data, width, height, centre, {
      minSize: Math.max(12, 0.015 * Math.min(width, height)),
      keepRadius: options.innerRadius,
      ...(img.white !== undefined && { white: img.white }),
    });
    if (boxes.length > 0) {
      const outside = maskOutside(boxes, width, height);
      const stop = mask;
      mask = stop ? outside.map((v, i) => v & (stop[i] as number)) : outside;
    }
  }
  const clipped = clippedRadius(img, centre, mask);
  let image = img;
  if (options.haloWindow !== null) {
    const whole = mask ? fillFromCircle(img.data, width, height, centre, mask) : img.data;
    image = { ...img, data: whiteTopHat(whole, width, height, options.haloWindow) };
  }
  return {
    image,
    ...(image !== img && { recorded: img }),
    ...(mask && { mask }),
    beamStop,
    start: Math.max(options.innerRadius, clipped),
  };
}

export interface ProfileOptions {
  /** Bin width, pixels. */
  binWidth: number;
  statistic: RadialStatistic;
  /** Half width of the SNIP background filter, pixels. */
  backgroundWidth: number;
  /** Elliptical distortion to undo; default none. */
  distortion?: Distortion | null;
}

export interface RingProfile {
  /** Radius, pixels, in even steps. */
  r: Float64Array;
  value: Float64Array;
  background: Float64Array;
  /** value − background. */
  net: Float64Array;
  /** The same as `net` without the halo filter, when it was used. */
  netRecorded?: Float64Array;
}

/** The radial profile of a prepared pattern and its background; null when hardly any is left. */
export function ringProfile(
  pattern: PreparedPattern,
  centre: CentrePoint,
  options: ProfileOptions,
): RingProfile | null {
  const take = (image: GrayImage) =>
    radialProfile(image, centre, {
      binWidth: options.binWidth,
      statistic: options.statistic,
      minCoverage: 0.5,
      ...(pattern.mask && { mask: pattern.mask }),
      distortion: options.distortion ?? null,
    });
  const p = take(pattern.image);
  const n = p.r.length;
  if (n < 5) return null;
  // The direct beam is left out: its steep fall is not background the SNIP filter can follow, and
  // it would dwarf the rings on a plot. So are circles before a gap hidden by the beam stop.
  const step = (p.r[n - 1] as number) - (p.r[n - 2] as number);
  let start = 0;
  p.r.forEach((v, i) => {
    if (v < pattern.start) start = i + 1;
    else if (i > 0 && v - (p.r[i - 1] as number) > 1.5 * step) start = i;
  });
  if (n - start < 5) return null;
  const width = options.backgroundWidth / step;
  const value = p.value.slice(start);
  const background = profileBackground(value, width);
  const above = (v: Float64Array, b: Float64Array) => v.map((x, i) => x - (b[i] as number));
  const recorded = pattern.recorded && take(pattern.recorded).value.slice(start);
  return {
    r: p.r.slice(start),
    value,
    background,
    net: above(value, background),
    ...(recorded && { netRecorded: above(recorded, profileBackground(recorded, width)) }),
  };
}
