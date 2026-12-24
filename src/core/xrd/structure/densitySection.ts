/*
 * Geometry of a drawn section of a density map: a plane parallel to two cell axes, in Å, with the
 * first axis across the page and the second at its true angle to it, contour lines, and the atoms
 * close to the plane.
 */

import type { Cell } from '../reference/powder';
import { cellVolume } from '../rietveld/cell';
import {
  contourSegments,
  sectionAxes,
  sectionValues,
  type DensityMap,
  type Section,
} from './density';
import type { CellAtom, Vec3 } from './geometry';

const RAD = Math.PI / 180;
/** Atoms and peaks within this distance (Å) of the plane are marked. */
export const PLANE_REACH = 0.4;
/** Contour lines drawn on each side of zero at most. */
const MAX_LEVELS = 20;

export interface SectionDrawing {
  /** Extent of the drawing, Å. */
  width: number;
  height: number;
  /** Page position (Å, y downwards) of fractional coordinates along the two axes. */
  place: (u: number, v: number) => [number, number];
  /** Fractional coordinates of a page position. */
  locate: (x: number, y: number) => [number, number];
  /** Density (e/Å³) at fractional coordinates of the plane. */
  valueAt: (u: number, v: number) => number;
  outline: string;
  /** SVG paths of the lines above and below zero, together per sign. */
  positive: string;
  negative: string;
  levels: { positive: number; negative: number };
  min: number;
  max: number;
}

/** 1, 2 or 5 times a power of ten, at least v. */
export function niceStep(v: number): number {
  if (!(v > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(v));
  const m = [1, 2, 5, 10].find((q) => q * power >= v * (1 - 1e-9)) as number;
  return Number((m * power).toPrecision(1));
}

/**
 * Suggested contour step: a fifteenth of the largest value for the F_o and F_c maps. For the
 * difference map its rms, but not below a fiftieth of an oxygen atom's height, so a map
 * with nothing in it looks empty.
 */
export const suggestedStep = (map: DensityMap, oxygenHeight: number): number =>
  niceStep(map.kind === 'difference' ? Math.max(map.rms, oxygenHeight / 50) : map.max / 15);

/** Contours and frame of one section. */
export function drawSection(
  map: DensityMap,
  cell: Cell,
  section: Section,
  step: number,
): SectionDrawing {
  const [iu, iv] = sectionAxes(section.axis);
  const lengths = [cell.a, cell.b, cell.c];
  const angles = [cell.alpha, cell.beta, cell.gamma];
  const lu = lengths[iu] as number;
  const lv = lengths[iv] as number;
  const angle = (angles[section.axis] as number) * RAD;
  const vx = lv * Math.cos(angle);
  const vy = lv * Math.sin(angle);
  const left = Math.min(0, vx);
  const width = lu + Math.abs(vx);
  const place = (u: number, v: number): [number, number] => [u * lu + v * vx - left, (1 - v) * vy];
  const locate = (x: number, y: number): [number, number] => {
    const v = 1 - y / vy;
    return [(x + left - v * vx) / lu, v];
  };
  const values = sectionValues(map, section);
  const { nu, nv } = values;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values.values) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const point = (p: number, q: number) =>
    place(p / nu, q / nv)
      .map((v) => v.toFixed(3))
      .join(' ');
  const path = (sign: 1 | -1) => {
    let d = '';
    let count = 0;
    for (let k = 1; k <= MAX_LEVELS && k * step < sign * (sign === 1 ? max : min); k++) {
      count++;
      for (const [p1, q1, p2, q2] of contourSegments(values, sign * k * step))
        d += `M${point(p1, q1)}L${point(p2, q2)}`;
    }
    return { d, count };
  };
  const positive = path(1);
  const negative = path(-1);
  const valueAt = (u: number, v: number) => {
    const p = Math.min(nu - 1e-9, Math.max(0, u * nu));
    const q = Math.min(nv - 1e-9, Math.max(0, v * nv));
    const [i, j] = [Math.floor(p), Math.floor(q)];
    const at = (a: number, b: number) => values.values[a * (nv + 1) + b] as number;
    const low = at(i, j) + (p - i) * (at(i + 1, j) - at(i, j));
    const high = at(i, j + 1) + (p - i) * (at(i + 1, j + 1) - at(i, j + 1));
    return low + (q - j) * (high - low);
  };
  const corner = (u: number, v: number) =>
    place(u, v)
      .map((c) => c.toFixed(3))
      .join(' ');
  return {
    width,
    height: vy,
    place,
    locate,
    valueAt,
    outline: `M${corner(0, 0)}L${corner(1, 0)}L${corner(1, 1)}L${corner(0, 1)}Z`,
    positive: positive.d,
    negative: negative.d,
    levels: { positive: positive.count, negative: negative.count },
    min,
    max,
  };
}

/** Distance (Å) of a point from the plane, to the nearest repeat of the plane. */
export function planeDistance(cell: Cell, { axis, height }: Section, x: Vec3): number {
  const [iu, iv] = sectionAxes(axis);
  const lengths = [cell.a, cell.b, cell.c];
  const angles = [cell.alpha, cell.beta, cell.gamma];
  const area =
    (lengths[iu] as number) * (lengths[iv] as number) * Math.sin((angles[axis] as number) * RAD);
  const t = (x[axis] as number) - height;
  return (Math.abs(t - Math.round(t)) * cellVolume(cell)) / area;
}

/** Atoms of the cell close enough to the plane to mark, each once per place on the page. */
export function atomsNearPlane(
  cell: Cell,
  section: Section,
  atoms: readonly CellAtom[],
): { label: string; u: number; v: number }[] {
  const [iu, iv] = sectionAxes(section.axis);
  const seen = new Map<string, { label: string; u: number; v: number }>();
  for (const atom of atoms) {
    if (planeDistance(cell, section, atom.x) > PLANE_REACH) continue;
    const [u, v] = [atom.x[iu] as number, atom.x[iv] as number];
    seen.set(`${atom.label} ${u.toFixed(2)} ${v.toFixed(2)}`, { label: atom.label, u, v });
  }
  return [...seen.values()];
}
