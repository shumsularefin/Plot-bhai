/*
 * Synthetic single-crystal spot patterns with a known answer, for the example data and the tests.
 *
 * The reflections of the zone [u v w] are the h with h·u = 0. Their positions come from Cartesian
 * reciprocal vectors, g = M⁻ᵀ h with M the orthogonalisation matrix of the cell
 * (core/xrd/structure/geometry.ts), projected on two axes normal to the zone axis. This is a
 * different route from the metric tensor used for the indexing (zoneAxis.ts), so one checks the
 * other. A spot is a Gaussian; its height follows the square root of the kinematic |F|², as a
 * display with the usual contrast shows it, and falls off with g. Forbidden reflections that double
 * diffraction can produce get a small height of their own.
 *
 * The image is the smooth background of synthetic.ts, a saturated direct beam, the spots and
 * Gaussian noise with a fixed seed, clipped to 0…255.
 */

import { invert } from '../math/linear';
import { cartesianMatrix, toCartesian } from '../xrd/structure/geometry';
import { random } from './synthetic';
import type { Hkl, ZonePhase } from './zoneAxis';

export interface ZoneReflection {
  hkl: Hkl;
  /** In-plane position, Å⁻¹: x right, y up, the zone axis towards the viewer. */
  x: number;
  y: number;
  /** Kinematic |F|² relative to the strongest = 1; 0 when forbidden. */
  relative: number;
  /** Forbidden, but the sum of two allowed reflections of the zone. */
  double: boolean;
}

/** The reflections of a zone out to gMax (Å⁻¹) with their positions, turned by `turn` radians. */
export function zoneReflections(
  zone: ZonePhase,
  axis: Hkl,
  gMax: number,
  turn = 0,
): ZoneReflection[] {
  const { cell } = zone.phase;
  const m = cartesianMatrix(cell);
  const inverse = invert([m.slice(0, 3), m.slice(3, 6), m.slice(6, 9)]);
  if (!inverse) return [];
  const g = (h: Hkl) =>
    [0, 1, 2].map((i) =>
      h.reduce((s, v, j) => s + v * ((inverse[j] as number[])[i] as number), 0),
    ) as Hkl;
  const dot3 = (p: Hkl, q: Hkl) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const unit = (p: Hkl) => p.map((v) => v / Math.sqrt(dot3(p, p))) as Hkl;
  const found: { hkl: Hkl; v: Hkl; f2: number }[] = [];
  const [a, b, c] = [cell.a, cell.b, cell.c].map((edge) => Math.floor(edge * gMax)) as Hkl;
  for (let h = -a; h <= a; h++)
    for (let k = -b; k <= b; k++)
      for (let l = -c; l <= c; l++) {
        const hkl: Hkl = [h, k, l];
        if ((h === 0 && k === 0 && l === 0) || dot3(hkl, axis) !== 0 || !zone.onLattice(hkl))
          continue;
        const v = g(hkl);
        if (dot3(v, v) <= gMax * gMax) found.push({ hkl, v, f2: zone.strength(hkl) });
      }
  const shortest = found.reduce<Hkl | null>(
    (best, r) => (!best || dot3(r.v, r.v) < dot3(best, best) - 1e-12 ? r.v : best),
    null,
  );
  if (!shortest) return [];
  const z = unit(toCartesian(m, axis));
  const ex = unit(shortest);
  const ey: Hkl = [
    z[1] * ex[2] - z[2] * ex[1],
    z[2] * ex[0] - z[0] * ex[2],
    z[0] * ex[1] - z[1] * ex[0],
  ];
  const strongest = found.reduce((s, r) => Math.max(s, r.f2), 0);
  const allowed = found.filter((r) => r.f2 > 1e-8 * strongest);
  const keys = new Set(allowed.map((r) => r.hkl.join()));
  return found.map(({ hkl, v, f2 }) => {
    const px = dot3(v, ex);
    const py = dot3(v, ey);
    const isAllowed = f2 > 1e-8 * strongest;
    return {
      hkl,
      x: px * Math.cos(turn) - py * Math.sin(turn),
      y: px * Math.sin(turn) + py * Math.cos(turn),
      relative: isAllowed ? f2 / strongest : 0,
      double:
        !isAllowed &&
        allowed.some((r) => keys.has(hkl.map((w, i) => w - (r.hkl[i] as number) + 0).join())),
    };
  });
}

export interface SyntheticSpots {
  width: number;
  height: number;
  /** Direct beam, continuous image coordinates (pixel i covers [i, i+1)). */
  cx: number;
  cy: number;
  /** Spots by position in the image and height above the background, grey levels. */
  spots: readonly { x: number; y: number; height: number }[];
  /** Gaussian width σ of a spot, pixels. */
  sigma: number;
  /** Background height at the centre and its half-fall radius (pixels). */
  background: number;
  backgroundRadius: number;
  /** Standard deviation of the noise, grey levels. */
  noise: number;
  seed?: number;
}

/** Image positions and heights of reflections: `strongest` for the strongest, less farther out. */
export function placeSpots(
  reflections: readonly ZoneReflection[],
  at: { cx: number; cy: number; gPerPixel: number },
  strongest = 230,
): SyntheticSpots['spots'] {
  return reflections
    .map((r) => {
      const g2 = r.x * r.x + r.y * r.y;
      const amplitude = r.double ? 0.15 : Math.sqrt(r.relative);
      return {
        x: at.cx + r.x / at.gPerPixel,
        y: at.cy - r.y / at.gPerPixel,
        height: strongest * amplitude * Math.exp(-g2 / 1.2),
      };
    })
    .filter((s) => s.height > 0.5);
}

/** The pattern as 8-bit grey levels, row by row. */
export function spotPattern(p: SyntheticSpots): Uint8Array {
  const { width, height, sigma } = p;
  const next = random(p.seed ?? 1);
  const gauss = () =>
    Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next());
  const level = new Float64Array(width * height);
  const add = (x0: number, y0: number, top: number, s: number) => {
    const reach = Math.ceil(5 * s);
    for (let y = Math.max(0, Math.floor(y0 - reach)); y <= Math.min(height - 1, y0 + reach); y++)
      for (let x = Math.max(0, Math.floor(x0 - reach)); x <= Math.min(width - 1, x0 + reach); x++) {
        const d2 = (x + 0.5 - x0) ** 2 + (y + 0.5 - y0) ** 2;
        level[y * width + x] = (level[y * width + x] as number) + top * Math.exp(-d2 / (2 * s * s));
      }
  };
  for (const s of p.spots) add(s.x, s.y, s.height, sigma);
  // The direct beam: far beyond white, so it saturates as on a detector.
  add(p.cx, p.cy, 1500, 1.4 * sigma);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const r = Math.hypot(x + 0.5 - p.cx, y + 0.5 - p.cy);
      const v =
        (level[y * width + x] as number) +
        p.background / (1 + (r / p.backgroundRadius) ** 2) +
        (p.noise > 0 ? p.noise * gauss() : 0);
      out[y * width + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  return out;
}
