/*
 * Electron density maps from observed and calculated structure factors (structureFactors.ts), by
 * Fourier synthesis over the unit cell (International Tables Vol. B, chapter 1.3):
 *
 *   ρ(x) = (1/V) Σ_h C(h) exp(−2πi h·x),    e/Å³, V the cell volume in Å³,
 *
 * over every measured reflection and its equivalents, with
 *   F_o map         C = |F_o| exp(iφ_c),
 *   F_c map         C = F_c,
 *   difference map  C = (|F_o| − |F_c|) exp(iφ_c),
 * φ_c the phase of the calculated F_c. F(000), the number of electrons in the cell, is added to the
 * F_o and F_c maps (not to the difference). The sum is one 3D fast Fourier transform.
 *
 * Limits: the sum stops at the smallest d measured, so every atom is surrounded by ripples (series
 * termination), which nearly cancel in the difference map. The phases, and from a powder also
 * the split of overlapped reflections, come from the model, so the maps are biased towards it.
 *
 * Noise of the difference map from the counting statistics, for random errors
 * (D. W. J. Cruickshank, Acta Cryst. 2 (1949) 65–82):
 *   σ(Δρ) = (1/V) √( Σ_h σ²(F_o) ),   σ(F_o) = σ(F_o²) / (2F_o), at most √σ(F_o²).
 */

import { Fft3, fftSize, type GridSize } from '../../math/fft';
import type { Cell, FormFactor, FormFactors } from '../reference/powder';
import { expandAtoms, xrayScattering } from '../reference/powder';
import { parseSymop, type Symop } from '../reference/symmetry';
import type { StoredStructure } from '../reference/types';
import { cellVolume } from '../rietveld/cell';
import { specialPosition } from '../rietveld/structure';
import { applySymop, distance, type Vec3 } from './geometry';
import {
  complexStructureFactor,
  type StructureFactorList,
  type StructureFactorRow,
} from './structureFactors';

export type MapKind = 'observed' | 'calculated' | 'difference';

export interface DensityMap {
  kind: MapKind;
  size: GridSize;
  /** ρ (e/Å³) at (i/n₁, j/n₂, k/n₃), index (i · n₂ + j) · n₃ + k. */
  values: Float32Array;
  min: number;
  max: number;
  /** Root mean square deviation from the mean, e/Å³. */
  rms: number;
}

/** An atom near a peak of the difference map. */
export interface Neighbour {
  label: string;
  distance: number;
}

export type PeakReading = 'missing' | 'at-atom' | 'near-atom' | 'weak';

export interface DensityPeak {
  /** Fractional position, one per set of equivalent peaks. */
  x: Vec3;
  /** Number of equivalent peaks in the cell. */
  multiplicity: number;
  /** Height (e/Å³), negative for a hole. */
  height: number;
  neighbours: Neighbour[];
  reading: PeakReading;
}

/** Largest number of grid points; the spacing is widened for a cell that would need more. */
const MAX_POINTS = 3_000_000;
/** Grid spacing as a fraction of the smallest d, and the widest spacing used, Å. */
const SPACING = 0.15;
const MAX_SPACING = 0.15;

/** Grid of the cell with a spacing of about d_min/7, at most 0.15 Å. */
export function densityGrid(cell: Cell, dMin: number): GridSize {
  let spacing = Math.min(MAX_SPACING, SPACING * dMin);
  for (;;) {
    const size = [cell.a, cell.b, cell.c].map((v) => fftSize(Math.max(4, v / spacing)));
    const [n1, n2, n3] = size as [number, number, number];
    if (n1 * n2 * n3 <= MAX_POINTS) return [n1, n2, n3];
    spacing *= 1.1;
  }
}

const modulo = (v: number, n: number) => ((v % n) + n) % n;

/** ρ on a grid from complex coefficients (their conjugates at −h must be in the list too). */
export function fourierSynthesis(
  size: GridSize,
  terms: Iterable<readonly [h: readonly [number, number, number], re: number, im: number]>,
  volume: number,
): Float32Array {
  const [n1, n2, n3] = size;
  const re = new Float64Array(n1 * n2 * n3);
  const im = new Float64Array(re.length);
  for (const [h, a, b] of terms) {
    const at = (modulo(h[0], n1) * n2 + modulo(h[1], n2)) * n3 + modulo(h[2], n3);
    re[at] = (re[at] as number) + a;
    im[at] = (im[at] as number) + b;
  }
  new Fft3(size).transform(re, im, -1);
  return Float32Array.from(re, (v) => v / volume);
}

export interface DensityInput {
  cell: Cell;
  structure: StoredStructure;
  factors: FormFactors;
  list: StructureFactorList;
}

export interface DensityResult {
  maps: Record<MapKind, DensityMap>;
  peaks: DensityPeak[];
  dMin: number;
  /** Counting noise of the difference map, e/Å³; NaN when the reflections have no s.u. */
  noise: number;
  /** Height an oxygen atom (U = 0.01 Å²) would have at this resolution, e/Å³. */
  oxygenHeight: number;
  /** Reflections used and how many are mostly their own (isolation of at least 0.5). */
  reflections: number;
  isolated: number;
}

function summarise(kind: MapKind, size: GridSize, values: Float32Array): DensityMap {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let squares = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    squares += v * v;
  }
  const mean = sum / values.length;
  const rms = Math.sqrt(Math.max(0, squares / values.length - mean * mean));
  return { kind, size, values, min, max, rms };
}

const amplitude = (row: StructureFactorRow) => Math.sqrt(Math.max(0, row.fo2));

/** The three maps, and the peaks and holes of the difference map. */
export function densityMaps({ cell, structure, factors, list }: DensityInput): DensityResult {
  const ops = structure.ops.map(parseSymop);
  const sites = expandAtoms({ cell, ops, atoms: structure.atoms });
  const volume = cellVolume(cell);
  const size = densityGrid(cell, list.dMin);
  const f000 = sites.reduce(
    (s, site) => s + site.occupancy * xrayScattering(factors[site.element] as FormFactor, 0),
    0,
  );
  type Term = [[number, number, number], number, number];
  const terms: Record<MapKind, Term[]> = {
    observed: [[[0, 0, 0], f000, 0]],
    calculated: [[[0, 0, 0], f000, 0]],
    difference: [],
  };
  const oxygen = factors['O'] as FormFactor;
  let variance = 0;
  let oxygenSum = 0;
  for (const row of list.rows) {
    const fo = amplitude(row);
    const fc = Math.sqrt(row.fc2);
    const su = Math.min(row.sigma / (2 * Math.max(fo, 1e-9)), Math.sqrt(row.sigma));
    const s2 = 1 / (4 * row.d * row.d);
    variance += row.members.length * su * su;
    oxygenSum +=
      row.members.length * xrayScattering(oxygen, s2) * Math.exp(-8 * Math.PI ** 2 * 0.01 * s2);
    if (!(fc > 1e-6)) continue;
    for (const h of row.members) {
      const [re, im] = complexStructureFactor(sites, h, row.d, factors);
      terms.calculated.push([h, re, im]);
      terms.observed.push([h, (re * fo) / fc, (im * fo) / fc]);
      terms.difference.push([h, (re * (fo - fc)) / fc, (im * (fo - fc)) / fc]);
    }
  }
  const map = (kind: MapKind) => summarise(kind, size, fourierSynthesis(size, terms[kind], volume));
  const maps = {
    observed: map('observed'),
    calculated: map('calculated'),
    difference: map('difference'),
  };
  const noise = Math.sqrt(variance) / volume;
  const oxygenHeight = (oxygenSum + xrayScattering(oxygen, 0)) / volume;
  return {
    maps,
    peaks: differencePeaks(maps.difference, cell, ops, structure, noise, oxygenHeight),
    dMin: list.dMin,
    noise,
    oxygenHeight,
    reflections: list.rows.length,
    isolated: list.rows.filter((r) => r.isolation >= 0.5).length,
  };
}

/** Local maxima of a map (26 neighbours, periodic), refined by a parabola along each axis. */
export function mapMaxima(
  size: GridSize,
  values: ArrayLike<number>,
  sign: 1 | -1,
  above: number,
): { x: Vec3; height: number }[] {
  const [n1, n2, n3] = size;
  const at = (i: number, j: number, k: number) =>
    sign * (values[(modulo(i, n1) * n2 + modulo(j, n2)) * n3 + modulo(k, n3)] as number);
  const out: { x: Vec3; height: number }[] = [];
  for (let i = 0; i < n1; i++)
    for (let j = 0; j < n2; j++)
      for (let k = 0; k < n3; k++) {
        const v = at(i, j, k);
        if (v < above) continue;
        let top = true;
        for (let a = -1; a <= 1 && top; a++)
          for (let b = -1; b <= 1 && top; b++)
            for (let c = -1; c <= 1; c++) {
              if (a === 0 && b === 0 && c === 0) continue;
              const w = at(i + a, j + b, k + c);
              // Equal neighbours: the first in reading order is kept.
              if (w > v || (w === v && (a < 0 || (a === 0 && (b < 0 || (b === 0 && c < 0)))))) {
                top = false;
                break;
              }
            }
        if (!top) continue;
        let height = v;
        const shift = (lo: number, hi: number) => {
          const curve = lo - 2 * v + hi;
          if (!(curve < 0)) return 0;
          const s = Math.max(-0.5, Math.min(0.5, (lo - hi) / (2 * curve)));
          height -= 0.25 * (lo - hi) * s;
          return s;
        };
        const x: Vec3 = [
          (i + shift(at(i - 1, j, k), at(i + 1, j, k))) / n1,
          (j + shift(at(i, j - 1, k), at(i, j + 1, k))) / n2,
          (k + shift(at(i, j, k - 1), at(i, j, k + 1))) / n3,
        ];
        out.push({ x: x.map((q) => modulo(q, 1)) as Vec3, height: sign * height });
      }
  return out.sort((p, q) => sign * (q.height - p.height));
}

const nearest = (from: Vec3, to: Vec3): Vec3 =>
  to.map((v, i) => v - Math.round(v - (from[i] as number))) as Vec3;

/** Shortest distance (Å) from x to any image of y, over the neighbouring cells. */
export function shortestDistance(cell: Cell, ops: readonly Symop[], x: Vec3, y: Vec3): number {
  let best = Infinity;
  for (const op of ops) {
    const image = nearest(x, applySymop(op, y));
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++)
          best = Math.min(best, distance(cell, x, [image[0] + a, image[1] + b, image[2] + c]));
  }
  return best;
}

/** One peak per set of equivalent ones, moved onto the special position it is closest to. */
export function uniquePeaks(
  cell: Cell,
  ops: readonly Symop[],
  peaks: readonly { x: Vec3; height: number }[],
  limit: number,
  merge = 0.4,
): { x: Vec3; height: number; multiplicity: number }[] {
  const out: { x: Vec3; height: number; multiplicity: number }[] = [];
  for (const peak of peaks) {
    if (out.length >= limit) break;
    // Rounding finds the nearest repeat here, since `merge` is far below half a cell edge.
    const images = ops.map((op) => applySymop(op, peak.x));
    if (out.some((p) => images.some((image) => distance(cell, p.x, nearest(p.x, image)) < merge)))
      continue;
    // Images closer than `merge` are one peak on a symmetry element: take their mean.
    let sum = [0, 0, 0];
    let n = 0;
    for (const raw of images) {
      const image = nearest(peak.x, raw);
      if (distance(cell, peak.x, image) >= merge) continue;
      sum = sum.map((v, i) => v + (image[i] as number));
      n++;
    }
    const x = specialPosition(ops, sum.map((v) => modulo(v / Math.max(n, 1), 1)) as Vec3);
    out.push({ x, height: peak.height, multiplicity: Math.round(ops.length / Math.max(n, 1)) });
  }
  return out;
}

/** Closer to an atom than this (Å), a feature belongs to the atom itself. */
const AT_ATOM = 0.6;
/** Closer than this (Å) no further atom fits; X-ray powder data do not show hydrogen. */
const TOO_CLOSE = 1.3;

/**
 * The strongest peaks and holes of the difference map with the atoms around them. A peak is read as
 * a possible missing atom only when it is far enough from every atom, at least four times the rms
 * of the map and three times its counting noise, and at least a fifth of an oxygen atom's height.
 */
export function differencePeaks(
  map: DensityMap,
  cell: Cell,
  ops: readonly Symop[],
  structure: StoredStructure,
  noise: number,
  oxygenHeight: number,
  count = 8,
): DensityPeak[] {
  const above = Math.max(2 * map.rms, 1e-3 * oxygenHeight);
  const strong = Math.max(
    4 * map.rms,
    3 * (Number.isFinite(noise) ? noise : 0),
    0.2 * oxygenHeight,
  );
  return ([1, -1] as const).flatMap((sign) =>
    uniquePeaks(
      cell,
      ops,
      mapMaxima(map.size, map.values, sign, above),
      sign === 1 ? count : Math.ceil(count / 2),
    ).map((peak) => {
      const neighbours = structure.atoms
        .map((atom) => ({
          label: atom.label,
          distance: shortestDistance(cell, ops, peak.x, atom.x),
        }))
        .sort((p, q) => p.distance - q.distance)
        .slice(0, 3);
      const closest = neighbours[0]?.distance ?? Infinity;
      const reading: PeakReading =
        Math.abs(peak.height) < strong
          ? 'weak'
          : closest < AT_ATOM
            ? 'at-atom'
            : closest < TOO_CLOSE || sign === -1
              ? 'near-atom'
              : 'missing';
      return { ...peak, neighbours, reading };
    }),
  );
}

/** A plane of the map: axis 0, 1 or 2 held at a fractional height. */
export interface Section {
  axis: 0 | 1 | 2;
  height: number;
}

/** The two axes that span a section, in the order drawn (across, up). */
export const sectionAxes = (axis: 0 | 1 | 2): [0 | 1 | 2, 0 | 1 | 2] =>
  axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];

/** Values on a section, one cell in each direction with the closing edge, (nu + 1) × (nv + 1). */
export function sectionValues(
  map: DensityMap,
  { axis, height }: Section,
): { nu: number; nv: number; values: Float64Array } {
  const [u, v] = sectionAxes(axis);
  const nu = map.size[u];
  const nv = map.size[v];
  const n = map.size[axis];
  const t = modulo(height, 1) * n;
  const low = Math.floor(t);
  const part = t - low;
  const [, n2, n3] = map.size;
  const at = (p: number, q: number, r: number) => {
    const index = [0, 0, 0];
    index[u] = p % nu;
    index[v] = q % nv;
    index[axis] = r % n;
    const [i, j, k] = index as [number, number, number];
    return map.values[(i * n2 + j) * n3 + k] as number;
  };
  const values = new Float64Array((nu + 1) * (nv + 1));
  for (let p = 0; p <= nu; p++)
    for (let q = 0; q <= nv; q++)
      values[p * (nv + 1) + q] = (1 - part) * at(p, q, low) + part * at(p, q, low + 1);
  return { nu, nv, values };
}

/**
 * Contour of one level as line segments in grid units, by marching squares with linear
 * interpolation; a saddle cell is split by the mean of its corners.
 */
export function contourSegments(
  { nu, nv, values }: { nu: number; nv: number; values: ArrayLike<number> },
  level: number,
): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const at = (p: number, q: number) => (values[p * (nv + 1) + q] as number) - level;
  for (let p = 0; p < nu; p++)
    for (let q = 0; q < nv; q++) {
      const a = at(p, q);
      const b = at(p + 1, q);
      const c = at(p + 1, q + 1);
      const d = at(p, q + 1);
      const cross = (s: number, t: number) => s / (s - t);
      const points: [number, number][] = [];
      if (a > 0 !== b > 0) points.push([p + cross(a, b), q]);
      if (b > 0 !== c > 0) points.push([p + 1, q + cross(b, c)]);
      if (c > 0 !== d > 0) points.push([p + 1 - cross(c, d), q + 1]);
      if (d > 0 !== a > 0) points.push([p, q + 1 - cross(d, a)]);
      const add = (i: number, j: number) => {
        const [s, t] = [points[i], points[j]] as [[number, number], [number, number]];
        out.push([s[0], s[1], t[0], t[1]]);
      };
      if (points.length === 2) add(0, 1);
      else if (points.length === 4) {
        // Edges in order ab, bc, cd, da: join around the corners that differ from the centre.
        if (a + b + c + d > 0 === a > 0) {
          add(0, 1);
          add(2, 3);
        } else {
          add(3, 0);
          add(1, 2);
        }
      }
    }
  return out;
}

/**
 * Text map file (.grd) of the periodic cell as GSAS and GSAS-II write it (GSASII/exports/
 * G2export_map.py) and VESTA reads it (VESTA manual, "Periodic volumetric-data"): a title, the
 * cell, the grid, then ρ (e/Å³) with the index along a slowest and along c fastest.
 */
export function grdFile(map: DensityMap, cell: Cell, title: string): string {
  const lines = [
    title.replace(/\s+/g, ' '),
    [cell.a, cell.b, cell.c].map((v) => ` ${v.toFixed(5).padStart(9)}`).join('') +
      [cell.alpha, cell.beta, cell.gamma].map((v) => ` ${v.toFixed(3).padStart(9)}`).join(''),
    map.size.map((n) => ` ${String(n).padStart(3)}`).join(''),
  ];
  for (let i = 0; i < map.values.length; i += 6)
    lines.push(Array.from(map.values.subarray(i, i + 6), (v) => ` ${v.toExponential(5)}`).join(''));
  return `${lines.join('\n')}\n`;
}
