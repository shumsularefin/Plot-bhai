/*
 * Observed and calculated structure factors of one phase after a Rietveld refinement or a Le Bail
 * fit, on one scale, for reflection files and electron density maps.
 *
 * Calculated:  F(h) = Σ_j o_j f_j(s) T_j exp(2πi h·x_j) over the atoms j of the cell, s = 1/(2d),
 * with the refined atoms, neutral-atom scattering factors, and the refined overall displacement
 * factor B added to every atom. Anomalous dispersion is left out: a density map needs the phases of
 * the normal scattering, and the observed values below are put on that scale.
 *
 * Observed (H. M. Rietveld, J. Appl. Cryst. 2 (1969) 65–71): the refinement shares the observed
 * counts out in proportion to the calculated profiles, so for the reflections of one line
 *   Σ m F_o² = Σ m F_c² · I_obs / I_calc.
 * Reflections at exactly the same d (different families, or (h k l) and (k h l) of a low Laue
 * class) cannot be told apart by a powder pattern; the sum is shared in proportion to F_c² when
 * there is a structure, and equally when there is none. F_o² of overlapped reflections therefore
 * leans towards the model. In Le Bail mode the F_o² come from the extraction and are only put on
 * the scale of F_c², with k = Σ m √(F_o² F_c²) / Σ m F_o² for the amplitudes.
 */

import type { Cell, FormFactor, FormFactors, Site } from '../reference/powder';
import {
  dSpacing,
  expandAtoms,
  reciprocalMetric,
  xrayScattering,
  type Crystal,
} from '../reference/powder';
import {
  isSystematicAbsence,
  orbitRepresentative,
  parseSymop,
  rotateHkl,
  type Symop,
} from '../reference/symmetry';
import type { StoredStructure } from '../reference/types';
import { cellKind } from '../rietveld/cell';
import { familyKey, type Hkl } from '../rietveld/reflections';
import type { ReflectionRow } from '../rietveld/refine';
import { specialPosition } from '../rietveld/structure';

export interface StructureFactorRow {
  /** Representative of the reflections equivalent by the Laue symmetry. */
  hkl: Hkl;
  /** Every equivalent reflection, both signs. */
  members: Hkl[];
  d: number;
  twoTheta: number;
  /** Observed |F|² (electron units²; arbitrary scale without a structure) and its s.u. */
  fo2: number;
  sigma: number;
  /** Calculated |F|² (NaN without a structure) and phase of F_c (degrees, −180 to 180). */
  fc2: number;
  phase: number;
  /** Share of the net pattern under the line that is this reflection's own (0 to 1). */
  isolation: number;
}

export interface StructureFactorList {
  rows: StructureFactorRow[];
  leBail: boolean;
  /** Agreement of the amplitudes, Σ|F_o − F_c| / Σ F_o over the rows; NaN without a structure. */
  rF: number;
  /** Smallest d-spacing measured, Å. */
  dMin: number;
}

/** Complex F(h) of one reflection from the atoms of the cell, without anomalous dispersion. */
export function complexStructureFactor(
  sites: readonly Site[],
  [h, k, l]: readonly number[] & Hkl,
  d: number,
  factors: FormFactors,
): [number, number] {
  const s2 = 1 / (4 * d * d);
  const scattering = new Map<string, number>();
  let re = 0;
  let im = 0;
  for (const site of sites) {
    let f = scattering.get(site.element);
    if (f === undefined) {
      f = xrayScattering(factors[site.element] as FormFactor, s2);
      scattering.set(site.element, f);
    }
    const u = site.u;
    const t = u
      ? Math.exp(
          -2 *
            Math.PI ** 2 *
            (h * h * u[0] +
              k * k * u[4] +
              l * l * u[8] +
              2 * (h * k * u[1] + h * l * u[2] + k * l * u[5])),
        )
      : Math.exp(-8 * Math.PI ** 2 * site.uIso * s2);
    const phase = 2 * Math.PI * (h * site.x[0] + k * site.x[1] + l * site.x[2]);
    re += site.occupancy * f * t * Math.cos(phase);
    im += site.occupancy * f * t * Math.sin(phase);
  }
  return [re, im];
}

/**
 * The structure as the pattern was calculated from it: atoms on their exact special positions,
 * missing displacement parameters as 0, and the overall B (Å²) of the phase added to every atom
 * (U + B/8π², for anisotropic atoms along the reciprocal metric).
 */
export function effectiveStructure(
  cell: Cell,
  structure: StoredStructure,
  overallB: number,
): StoredStructure {
  const ops = structure.ops.map(parseSymop);
  const extra = overallB / (8 * Math.PI ** 2);
  const g = reciprocalMetric(cell);
  const pairs = [
    [0, 0],
    [1, 1],
    [2, 2],
    [0, 1],
    [0, 2],
    [1, 2],
  ] as const;
  return {
    ops: structure.ops,
    atoms: structure.atoms.map((atom) => ({
      ...atom,
      x: specialPosition(ops, atom.x),
      uIso: atom.uAniso ? atom.uIso : (atom.uIso ?? 0) + extra,
      uAniso: atom.uAniso
        ? (atom.uAniso.map((u, q) => {
            const [i, j] = pairs[q] as readonly [number, number];
            const cosStar =
              (g[i * 3 + j] as number) / Math.sqrt((g[i * 4] as number) * (g[j * 4] as number));
            return u + extra * cosStar;
          }) as [number, number, number, number, number, number])
        : null,
    })),
  };
}

/** Every reflection equivalent to h by the operators' rotations, with both signs. */
export function laueOrbit(ops: readonly Symop[], h: Hkl): Hkl[] {
  const seen = new Map<string, Hkl>();
  for (const op of ops) {
    const g = rotateHkl(op, h);
    for (const sign of [1, -1]) {
      const e = g.map((v) => sign * v + 0) as Hkl;
      seen.set(e.join(' '), e);
    }
  }
  return [...seen.values()];
}

/** Every (h k l) with d ≥ dMin, grouped by the lattice symmetry's family key. */
function families(cell: Cell, system: string, dMin: number): Map<string, Hkl[]> {
  const g = reciprocalMetric(cell);
  const key = familyKey(cell, cellKind(system, cell));
  const out = new Map<string, Hkl[]>();
  const [hMax, kMax, lMax] = [cell.a, cell.b, cell.c].map((v) => Math.floor(v / dMin)) as Hkl;
  for (let h = -hMax; h <= hMax; h++)
    for (let k = -kMax; k <= kMax; k++)
      for (let l = -lMax; l <= lMax; l++) {
        if ((h === 0 && k === 0 && l === 0) || dSpacing(g, h, k, l) < dMin) continue;
        const id = key([h, k, l]);
        const group = out.get(id);
        if (group) group.push([h, k, l]);
        else out.set(id, [[h, k, l]]);
      }
  return out;
}

export interface StructureFactorInput {
  /** Refined cell (Å, degrees) and crystal system. */
  cell: Cell;
  crystalSystem: string;
  /** Effective structure (effectiveStructure), or null when the phase has none. */
  structure: StoredStructure | null;
  reflections: readonly ReflectionRow[];
  leBail: boolean;
  factors: FormFactors;
}

/** Observed and calculated structure factors of every reflection the pattern measured. */
export function structureFactors(input: StructureFactorInput): StructureFactorList {
  const { cell, structure, leBail, factors } = input;
  const measured = input.reflections.filter((r) => r.iCalc > 0 && Number.isFinite(r.iObs));
  const empty = { rows: [], leBail, rF: NaN, dMin: NaN };
  if (measured.length === 0) return empty;
  const dMin = Math.min(...measured.map((r) => r.d));
  const groups = families(cell, input.crystalSystem, dMin * (1 - 1e-6));
  const key = familyKey(cell, cellKind(input.crystalSystem, cell));
  const crystal: Crystal | null = structure && {
    cell,
    ops: structure.ops.map(parseSymop),
    atoms: structure.atoms,
  };
  const ops = crystal?.ops ?? [];
  const sites = crystal ? expandAtoms(crystal) : [];

  // Reflections at exactly the same d are one line: only their sum is measured.
  interface Line {
    d: number;
    rows: ReflectionRow[];
    ids: Set<string>;
  }
  const lines: Line[] = [];
  for (const row of [...measured].sort((p, q) => q.d - p.d)) {
    const id = key(row.hkl);
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.d - row.d) < 1e-6 * row.d) {
      // With anisotropic broadening one family can have several peaks, each with its total.
      if (!last.ids.has(id)) last.rows.push(row);
      last.ids.add(id);
    } else lines.push({ d: row.d, rows: [row], ids: new Set([id]) });
  }

  const rows: StructureFactorRow[] = [];
  for (const line of lines) {
    const members = line.rows.flatMap((r) => groups.get(key(r.hkl)) ?? [r.hkl]);
    const left = new Set(members.map((h) => h.join(' ')));
    const classes: { hkl: Hkl; members: Hkl[]; fc2: number; phase: number }[] = [];
    for (const h of members) {
      if (!left.has(h.join(' '))) continue;
      const orbit = crystal ? laueOrbit(ops, h) : members;
      orbit.forEach((e) => left.delete(e.join(' ')));
      if (crystal && isSystematicAbsence(ops, h)) continue;
      const hkl = crystal ? orbitRepresentative(ops, h) : (line.rows[0] as ReflectionRow).hkl;
      const [re, im] = crystal ? complexStructureFactor(sites, hkl, line.d, factors) : [NaN, NaN];
      classes.push({
        hkl,
        members: orbit,
        fc2: re * re + im * im,
        phase: (Math.atan2(im, re) * 180) / Math.PI,
      });
    }
    const count = classes.reduce((s, c) => s + c.members.length, 0);
    if (count === 0) continue;
    const sum = (f: (r: ReflectionRow) => number) => line.rows.reduce((s, r) => s + f(r), 0);
    const refined = sum((r) => r.multiplicity * r.f2);
    const observed = sum((r) => (r.multiplicity * r.f2 * r.iObs) / r.iCalc);
    // Uncertainties of the families of one line are fully shared: they add linearly at most.
    const su = sum((r) => (r.multiplicity * r.f2 * (r.iObsSu ?? NaN)) / r.iCalc);
    const calculated = classes.reduce((s, c) => s + c.members.length * c.fc2, 0);
    const scale = !leBail && crystal && refined > 0 ? calculated / refined : 1;
    for (const c of classes) {
      const share = crystal && calculated > 0 ? c.fc2 / calculated : 1 / count;
      rows.push({
        hkl: c.hkl,
        members: c.members,
        d: line.d,
        twoTheta: (line.rows[0] as ReflectionRow).twoTheta,
        fo2: observed * scale * share,
        // The sharing among n classes adds the spread of an equal split.
        sigma: Math.hypot(
          su * scale * share,
          classes.length > 1 ? (observed * scale * share * (count - c.members.length)) / count : 0,
        ),
        fc2: c.fc2,
        phase: c.phase,
        isolation:
          (sum((r) => (r.isolation ?? NaN) * r.iCalc) / sum((r) => r.iCalc)) *
          Math.min(1, share * c.members.length),
      });
    }
  }

  if (leBail && crystal) {
    let top = 0;
    let bottom = 0;
    for (const r of rows) {
      top += r.members.length * Math.sqrt(Math.max(0, r.fo2) * r.fc2);
      bottom += r.members.length * Math.max(0, r.fo2);
    }
    const k2 = top > 0 && bottom > 0 ? (top / bottom) ** 2 : 1;
    for (const r of rows) {
      r.fo2 *= k2;
      r.sigma *= k2;
    }
  }
  let difference = 0;
  let total = 0;
  for (const r of rows) {
    const fo = Math.sqrt(Math.max(0, r.fo2));
    difference += Math.abs(fo - Math.sqrt(r.fc2));
    total += fo;
  }
  return { rows, leBail, rF: total > 0 ? difference / total : NaN, dMin };
}

/** Scale that keeps every value of a SHELX reflection file inside its eight characters. */
function hklScale(rows: readonly StructureFactorRow[]): number {
  const largest = Math.max(...rows.map((r) => Math.max(r.fo2, r.sigma)));
  // Two decimals are kept, so weak data on a small scale are written larger.
  if (!(largest > 0)) return 1;
  return largest > 99999 || largest < 1000 ? 10 ** Math.floor(Math.log10(99999 / largest)) : 1;
}

/**
 * SHELX HKLF 4 file: h, k, l in I4 and F_o², σ(F_o²) in F8.2, one line per independent reflection,
 * closed by a line of zeros. Readers stop there, so the notes after it are comments.
 */
export function shelxHkl(list: StructureFactorList, notes: readonly string[]): string {
  const scale = hklScale(list.rows);
  const field = (v: number) => {
    const text = (v * scale).toFixed(2);
    return (text.length > 8 ? text.slice(0, 8) : text).padStart(8);
  };
  const index = (h: Hkl) => h.map((v) => String(v).padStart(4)).join('');
  return [
    ...list.rows.map((r) => index(r.hkl) + field(r.fo2) + field(Math.max(r.sigma, 0.01 / scale))),
    `${index([0, 0, 0])}${field(0)}${field(0)}`,
    '',
    ...notes,
    ...(scale === 1 ? [] : [`F squared and sigma are multiplied by ${scale}.`]),
    '',
  ].join('\n');
}
