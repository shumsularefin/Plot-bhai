import { useMemo } from 'preact/hooks';
import type { RadiusScale } from '../../core/saed/calibration';
import {
  DEFAULT_SPOT_SETTINGS,
  searchSpots,
  spotAt,
  type SpotSearch,
  type SpotSettings,
} from '../../core/saed/spots';
import { fitSpotLattice, norm, type SpotLattice, type Vec2 } from '../../core/saed/spotLattice';
import {
  formatAxis,
  indexPattern,
  prepareZonePhase,
  rivals,
  type ObservedPattern,
  type ZonePhase,
  type ZoneSolution,
} from '../../core/saed/zoneAxis';
import type { Point } from '../../core/particles/geometry';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import type { DecodedImage } from '../particles/decode';
import { FACTORS, grayImageOf, scaleOf, workScaleOf } from './analysis';
import { spotDataOf, type SaedData } from './data';

export interface PatternSpot {
  /** Number shown to the user, from 1 at the centre outwards. */
  n: number;
  /** Original pixels. */
  x: number;
  y: number;
  height: number;
  intensity: number;
  /** Original pixels. */
  fwhm: number;
  /** found by the search, or added by a click */
  source: 'found' | 'added';
}

export const spotSettingsOf = (data: SaedData): SpotSettings => ({
  ...DEFAULT_SPOT_SETTINGS,
  ...spotDataOf(data).settings,
});

/** The search on the working copy, about the centre of the data; null without a centre. */
function computeSearch(image: DecodedImage, data: SaedData): SpotSearch | null {
  if (!data.centre) return null;
  const gray = grayImageOf(image);
  const k = workScaleOf(image, gray);
  const settings = spotSettingsOf(data);
  const scaled = (v: number | null) => (v === null ? null : v * k);
  return searchSpots(
    gray,
    { x: data.centre.x * k, y: data.centre.y * k },
    { ...settings, window: scaled(settings.window), innerRadius: scaled(settings.innerRadius) },
  );
}

/** How near two places must be to be the same spot, original pixels. */
const sameWithin = (image: Pick<DecodedImage, 'width' | 'height'>) =>
  Math.max(3, 0.005 * Math.min(image.width, image.height));

/** How far from a click a spot is looked for, original pixels. */
export const clickReach = (image: Pick<DecodedImage, 'width' | 'height'>) =>
  Math.max(6, 0.012 * Math.min(image.width, image.height));

const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The spots found (less those removed) and those added by hand, from the centre outwards. */
export function spotsOf(
  image: DecodedImage,
  data: SaedData,
  search: SpotSearch | null,
): PatternSpot[] {
  const centre = data.centre;
  if (!search || !centre) return [];
  const gray = grayImageOf(image);
  const k = workScaleOf(image, gray);
  const { added, removed } = spotDataOf(data);
  const near = sameWithin(image);
  const list: Omit<PatternSpot, 'n'>[] = search.spots
    .map((s) => ({
      x: s.x / k,
      y: s.y / k,
      height: s.height,
      intensity: s.intensity,
      fwhm: s.fwhm / k,
      source: 'found' as const,
    }))
    .filter((s) => !removed.some((r) => apart(r, s) < near));
  for (const p of added) {
    const s = spotAt(
      search.net,
      gray.width,
      gray.height,
      { x: p.x * k, y: p.y * k },
      { reach: clickReach(image) * k, window: search.window },
    );
    const spot = { ...s, x: s.x / k, y: s.y / k, fwhm: s.fwhm / k, source: 'added' as const };
    if (!list.some((q) => apart(q, spot) < near)) list.push(spot);
  }
  return list
    .sort((p, q) => apart(p, centre) - apart(q, centre))
    .map((spot, i) => ({ ...spot, n: i + 1 }));
}

/** The spot under a click, if any. */
export function spotNear(
  spots: readonly PatternSpot[],
  at: Point,
  reach: number,
): PatternSpot | null {
  let best: PatternSpot | null = null;
  for (const s of spots)
    if (apart(s, at) <= reach && (!best || apart(s, at) < apart(best, at))) best = s;
  return best;
}

/** The change to the data that removes a spot. */
export function removeSpotPatch(
  image: DecodedImage,
  data: SaedData,
  spot: PatternSpot,
): Partial<SaedData> {
  const spots = spotDataOf(data);
  const reach = clickReach(image) + sameWithin(image);
  return {
    spots:
      spot.source === 'added'
        ? { ...spots, added: spots.added.filter((p) => apart(p, spot) > reach) }
        : { ...spots, removed: [...spots.removed, { x: spot.x, y: spot.y }] },
  };
}

/** The change to the data that adds a spot at a click; a removed spot there comes back. */
export function addSpotPatch(image: DecodedImage, data: SaedData, at: Point): Partial<SaedData> {
  const spots = spotDataOf(data);
  const back = spots.removed.filter((r) => apart(r, at) <= clickReach(image));
  return {
    spots:
      back.length > 0
        ? { ...spots, removed: spots.removed.filter((r) => !back.includes(r)) }
        : { ...spots, added: [...spots.added, at] },
  };
}

/** Search, spots, lattice and scale of the current state, recomputed only when their inputs change. */
export function useSpots(image: DecodedImage, data: SaedData) {
  const { centre, image: info } = data;
  const settings = data.spots?.settings;
  const search = useMemo(
    () => computeSearch(image, data),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the parts of data the search reads
    [image, centre, settings, info],
  );
  const spots = useMemo(
    () => spotsOf(image, data, search),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the parts of data spotsOf reads
    [search, data.spots?.added, data.spots?.removed],
  );
  const lattice = useMemo(
    () =>
      centre
        ? fitSpotLattice(spots, centre, {
            // A pixel of the working copy, in original pixels.
            sigma: Math.max(1, image.width / grayImageOf(image).width),
          })
        : null,
    [spots, centre, image],
  );
  return { search, spots, lattice, scale: scaleOf(data) };
}

/** Å⁻¹ per pixel at a distance from the direct beam; 1 without a calibration. */
const perPixelAt = (scale: RadiusScale | null, r: number) =>
  scale && r > 0 ? scale.toG(r) / r : (scale?.gPerPixel ?? 1);

/** Image position of a point of the pattern (Å⁻¹, or pixels without a calibration). */
export function toImagePoint(lattice: SpotLattice, scale: RadiusScale | null, q: Vec2): Point {
  const g = norm(q);
  const k = scale && g > 0 ? scale.toRadius(g) / g : 1;
  return { x: lattice.centre.x + q[0] * k, y: lattice.centre.y - q[1] * k };
}

/** The pattern as the indexing sees it: relative to the fitted centre, y up. */
function observedPattern(
  image: DecodedImage,
  search: SpotSearch,
  spots: readonly PatternSpot[],
  lattice: SpotLattice,
  scale: RadiusScale | null,
): ObservedPattern {
  const { width, height } = grayImageOf(image);
  const k = width / image.width;
  const scaled = (v: Vec2): Vec2 => {
    const f = perPixelAt(scale, norm(v));
    return [v[0] * f, v[1] * f];
  };
  const offsets = spots.map((s): Vec2 => [s.x - lattice.centre.x, lattice.centre.y - s.y]);
  const size = Math.sqrt(offsets.reduce((s, v) => s + v[0] ** 2 + v[1] ** 2, 0) / 2);
  /** Inside the image, off the beam stop and the labels, and outside the direct beam. */
  const visible = (q: Vec2) => {
    const p = toImagePoint(lattice, scale, q);
    const x = Math.floor(p.x * k);
    const y = Math.floor(p.y * k);
    const margin = search.window / 2;
    if (x < margin || y < margin || x >= width - margin || y >= height - margin) return false;
    if (apart(p, lattice.centre) * k < search.innerRadius) return false;
    let free = 0;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) free += search.mask[(y + dy) * width + x + dx] as number;
    return free > 12;
  };
  return {
    a: scaled(lattice.a),
    b: scaled(lattice.b),
    spots: offsets.map((v, i) => ({ q: scaled(v), node: lattice.spots[i] ?? null })),
    calibrated: scale !== null,
    basisError: lattice.rms / Math.max(1, size),
    visible,
  };
}

const prepared = new WeakMap<ReferencePhase, ZonePhase>();
function zonePhaseOf(phase: ReferencePhase): ZonePhase {
  let zone = prepared.get(phase);
  if (!zone) {
    zone = prepareZonePhase(phase, FACTORS);
    prepared.set(phase, zone);
  }
  return zone;
}

/** Names a solution in the saved state. */
export const solutionKey = (s: Pick<ZoneSolution, 'phase' | 'family'>) =>
  `${s.phase.id} ${s.family.join(' ')}`;

/** "silicon [011]" for a list. */
export const solutionName = (s: ZoneSolution) => `${s.phase.name} ${formatAxis(s.axis)}`;

/** Solutions for the shown phases, best first, the chosen one, and those that fit as well as the best. */
export function useSolutions(
  image: DecodedImage,
  data: SaedData,
  { search, spots, lattice, scale }: ReturnType<typeof useSpots>,
) {
  const { scaleTolerancePercent, maxDistortionPercent, solution } = spotDataOf(data);
  const { phases, shown, calibration, scaleBar, calibrationCorrection } = data;
  const solutions = useMemo(() => {
    if (!search || !lattice) return [];
    const zones = phases.filter((p) => shown.includes(p.id)).map(zonePhaseOf);
    if (zones.length === 0) return [];
    return indexPattern(zones, observedPattern(image, search, spots, lattice, scale), {
      scaleTolerance: scaleTolerancePercent / 100,
      maxDistortion: maxDistortionPercent / 100,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scale is new each time; its inputs are listed
  }, [
    image,
    search,
    spots,
    lattice,
    phases,
    shown,
    scaleTolerancePercent,
    maxDistortionPercent,
    calibration,
    scaleBar,
    calibrationCorrection,
  ]);
  const chosen = solutions.find((s) => solutionKey(s) === solution) ?? solutions[0] ?? null;
  return { solutions, chosen, equals: rivals(solutions) };
}

/** Distance of a spot from the direct beam, original pixels: the centre of the lattice if there is one. */
export function spotDistance(
  { lattice }: Pick<ReturnType<typeof useSpots>, 'lattice'>,
  data: Pick<SaedData, 'centre'>,
  spot: Point,
): number {
  const centre = lattice?.centre ?? data.centre;
  return centre ? apart(spot, centre) : 0;
}

/** Indices for a mark on the image: "1 −1 1". */
export const spotLabel = (hkl: readonly number[]) =>
  // Wide spaces and true minus signs, so that 5 −1 1 cannot be read as 5 −11.
  hkl.map((v) => String(v).replace('-', '−')).join('\u2002');

/** A deviation with its sign; none when it rounds to zero. */
export const signed = (v: number, digits: number) => {
  const size = Math.abs(v).toFixed(digits);
  return Number(size) === 0 ? size : `${v < 0 ? '−' : '+'}${size}`;
};
