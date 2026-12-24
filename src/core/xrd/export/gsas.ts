/*
 * GSAS-II starting set: an instrument parameter file (.instprm) and a CIF per phase, so a
 * refinement made here can be checked or continued in GSAS-II (with the .xye of patternFile.ts).
 *
 * .instprm format, as read by GSAS-II's ReadInstprm (GSASIIfiles.py) and written in its
 * defaultIparms.py: a first line containing "GSAS-II", then name:value pairs separated by ";"
 * or new lines (Type, Bank, Lam1, Lam2, I(L2)/I(L1) or Lam, Zero, Polariz., Azimuth, U, V, W, X,
 * Y, Z, SH/L). Only the first line may be a comment (#): the reader skips one # line and reads
 * the next line as values whatever it is, and it stops at a # line once it has read values
 * (found by loading a file with two comment lines into GSAS-II, which failed). Checked against the GSAS-II source on GitHub (AdvancedPhotonSource/
 * GSAS-II, main branch, November 2026).
 *
 * GSAS-II conventions (from GSASIIpwd.py): 2θ_obs = 2θ_calc + Zero (degrees), the same sign as
 * here; Polariz. 0.5 is an unpolarised beam, as in this site's Lorentz–polarisation factor; the
 * profile is the Thompson–Cox–Hastings pseudo-Voigt (J. Appl. Cryst. 20 (1987) 79):
 *   Gaussian variance σ² = U tan²θ + V tanθ + W   (centidegrees², FWHM_G = √(8 ln 2) σ)
 *   Lorentzian FWHM   γ  = X / cosθ + Y tanθ + Z  (centidegrees)
 *   H⁵ = H_G⁵ + 2.69269 H_G⁴H_L + 2.42843 H_G³H_L² + 4.47163 H_G²H_L³ + 0.07842 H_G H_L⁴ + H_L⁵
 *   η  = 1.36603 q − 0.47719 q² + 0.11116 q³,  q = H_L / H.
 *
 * This site's profile is one pseudo-Voigt with FWHM² = U tan²θ + V tanθ + W (degrees²) and a
 * constant η. Converting it: a constant η fixes q (solve the cubic) and so H_G/H = r (solve the
 * quintic with H = 1); then σ² = r² H²/(8 ln 2) is exactly of the Caglioti form, and γ = q H is
 * fitted by least squares to X/cosθ + Y tanθ over the refined range. The result is a starting
 * point for GSAS-II, not the same model: refine it there.
 */

import type { Cell } from '../reference/powder';
import { tchEta, tchFwhm } from '../rietveld/tch';
import type { StoredAtom, StoredStructure } from '../reference/types';
import type { RietveldPhaseResult } from '../rietveld/refine';

const RAD = Math.PI / 180;
const LN2_8 = 8 * Math.LN2;

export { tchEta, tchFwhm };

/** Bisection for an increasing function on [0, 1]. */
function solve(f: (t: number) => number, target: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface TchProfile {
  /** centideg² */
  u: number;
  v: number;
  w: number;
  /** centideg */
  x: number;
  y: number;
  /** Largest relative difference of the TCH FWHM and of η from this site's profile in the range. */
  fwhmError: number;
  etaError: number;
}

/**
 * GSAS-II TCH parameters for this site's profile (U, V, W in degrees², 0 ≤ η ≤ 1) over 2θ from
 * `from` to `to` (degrees).
 */
export function tchFromPseudoVoigt(
  p: { u: number; v: number; w: number; eta: number },
  from: number,
  to: number,
): TchProfile {
  const eta = Math.min(1, Math.max(0, p.eta));
  const q = solve(tchEta, eta);
  const r = solve((t) => tchFwhm(t, q), 1);
  const g = (r * r * 1e4) / LN2_8; // deg² of FWHM² → centideg² of σ²
  const fwhm = (theta: number) =>
    Math.sqrt(Math.max(0, p.u * Math.tan(theta) ** 2 + p.v * Math.tan(theta) + p.w));
  // Least squares γ(θ) = X/cosθ + Y tanθ to γ = 100 q H(θ) on 50 points.
  const thetas = Array.from({ length: 50 }, (_, i) => ((from + ((to - from) * i) / 49) * RAD) / 2);
  let saa = 0;
  let sab = 0;
  let sbb = 0;
  let sat = 0;
  let sbt = 0;
  for (const t of thetas) {
    const a = 1 / Math.cos(t);
    const b = Math.tan(t);
    const target = 100 * q * fwhm(t);
    saa += a * a;
    sab += a * b;
    sbb += b * b;
    sat += a * target;
    sbt += b * target;
  }
  const det = saa * sbb - sab * sab;
  const x = (sat * sbb - sbt * sab) / det;
  const y = (saa * sbt - sab * sat) / det;
  const out = { u: g * p.u, v: g * p.v, w: g * p.w, x, y };
  let fwhmError = 0;
  let etaError = 0;
  for (const t of thetas) {
    const hg = Math.sqrt(
      LN2_8 * Math.max(0, out.u * Math.tan(t) ** 2 + out.v * Math.tan(t) + out.w),
    );
    const hl = out.x / Math.cos(t) + out.y * Math.tan(t);
    const h = tchFwhm(hg, hl) / 100;
    fwhmError = Math.max(fwhmError, Math.abs(h - fwhm(t)) / fwhm(t));
    etaError = Math.max(etaError, Math.abs(tchEta(hl / 100 / h) - eta));
  }
  return { ...out, fwhmError, etaError };
}

/**
 * Exact GSAS-II parameters for a refinement made with the TCH profile here, where H_G² =
 * U tan²θ + V tanθ + W (deg²) and H_L = X/cosθ + Y tanθ (deg): σ² = H_G²/(8 ln 2) in centideg²
 * and γ = H_L in centideg.
 */
export function tchExact(p: { u: number; v: number; w: number; x: number; y: number }): TchProfile {
  const g = 1e4 / LN2_8;
  return {
    u: g * p.u,
    v: g * p.v,
    w: g * p.w,
    x: 100 * p.x,
    y: 100 * p.y,
    fwhmError: 0,
    etaError: 0,
  };
}

export interface InstprmInput {
  kAlpha1: number;
  /** Kα2 wavelength and intensity ratio; ratio 0 writes a single wavelength. */
  kAlpha2: number;
  ratio: number;
  /** Zero shift, degrees 2θ. */
  zero: number;
  /** GSAS-II polarisation coefficient; missing means 0.5 (no monochromator). */
  polarisation?: number;
  profile: TchProfile;
  /** Axial divergence SH/L refined here; missing or 0 writes GSAS-II's default 0.002. */
  shl?: number;
  /** Header lines, written as comments. */
  comments: string[];
}

const n = (v: number) => Number(v.toPrecision(8)).toString();

/**
 * The .instprm text (Bragg–Brentano lab data). SH/L is the value refined here, or GSAS-II's default
 * 0.002 when none was: GSAS-II never computes a profile with less (GSASIIstrMath.getPowderProfile
 * takes max(SH/L, 0.002)), so a smaller value would not change its pattern.
 */
export function instprm(input: InstprmInput): string {
  const { profile: p } = input;
  const wave =
    input.ratio > 0
      ? `Lam1:${n(input.kAlpha1)};Lam2:${n(input.kAlpha2)};I(L2)/I(L1):${n(input.ratio)}`
      : `Lam:${n(input.kAlpha1)}`;
  return [
    // One comment line only: GSAS-II's reader skips a single # line and reads the next line as
    // values. "Bank" in a comment would be read as a bank header, so it is written in lower case.
    `#GSAS-II instrument parameter file; written by Plot Bhai as a starting point. ${input.comments
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(/Bank/g, 'bank')}`.trim(),
    'Type:PXC;Bank:1',
    `${wave};Zero:${n(input.zero)};Polariz.:${n(input.polarisation ?? 0.5)};Azimuth:0.0`,
    `U:${n(p.u)};V:${n(p.v)};W:${n(p.w)};X:${n(p.x)};Y:${n(p.y)};Z:0.0;SH/L:${n(input.shl && input.shl > 0 ? input.shl : 0.002)}`,
    'Diff-type:Bragg-Brentano',
    '',
  ].join('\n');
}

/** A CIF value: quoted when it has spaces or starts with a character CIF reserves. */
export const quoteCif = (s: string) =>
  /^[^\s'"_#$;[\]]+$/.test(s) ? s : `'${s.replace(/'/g, '’')}'`;

export interface CifPhaseInput {
  name: string;
  formula: string;
  spaceGroup: { hm: string; number: number };
  cell: Cell;
  structure: StoredStructure;
  /** Where the structure came from and what was refined, as comments. */
  comments: string[];
}

/**
 * A CIF 1.1 data block of one phase: cell, symmetry operators, atom sites (fractional x, y, z,
 * occupancy, U_iso in Å²) and anisotropic U where the source had them (U_iso is then '?').
 */
export function phaseCif(input: CifPhaseInput): string {
  const { cell, structure } = input;
  const f = (v: number) => Number(v.toPrecision(7)).toString();
  const lines = [
    ...input.comments.map((c) => `# ${c}`),
    `data_${input.name.replace(/[^A-Za-z0-9_-]+/g, '_') || 'phase'}`,
    `_chemical_name_common ${quoteCif(input.name)}`,
    `_chemical_formula_sum ${quoteCif(input.formula)}`,
    `_space_group_name_H-M_alt ${quoteCif(input.spaceGroup.hm)}`,
    `_space_group_IT_number ${input.spaceGroup.number}`,
    `_cell_length_a ${f(cell.a)}`,
    `_cell_length_b ${f(cell.b)}`,
    `_cell_length_c ${f(cell.c)}`,
    `_cell_angle_alpha ${f(cell.alpha)}`,
    `_cell_angle_beta ${f(cell.beta)}`,
    `_cell_angle_gamma ${f(cell.gamma)}`,
    'loop_',
    '_space_group_symop_operation_xyz',
    ...structure.ops.map((op) => `'${op}'`),
    'loop_',
    '_atom_site_label',
    '_atom_site_type_symbol',
    '_atom_site_fract_x',
    '_atom_site_fract_y',
    '_atom_site_fract_z',
    '_atom_site_occupancy',
    '_atom_site_U_iso_or_equiv',
    ...structure.atoms.map((a) =>
      [
        quoteCif(a.label),
        a.element,
        ...a.x.map(f),
        f(a.occupancy),
        // Atoms with anisotropic U only: '?' here, the values are in the aniso loop below.
        a.uIso === null ? '?' : f(a.uIso),
      ].join(' '),
    ),
  ];
  const aniso = structure.atoms.filter((a) => a.uAniso);
  if (aniso.length > 0)
    lines.push(
      'loop_',
      '_atom_site_aniso_label',
      ...['11', '22', '33', '12', '13', '23'].map((k) => `_atom_site_aniso_U_${k}`),
      ...aniso.map((a) => [quoteCif(a.label), ...(a.uAniso ?? []).map(f)].join(' ')),
    );
  return `${lines.join('\n')}\n`;
}

/** What an .instprm file gives this site: the TCH instrument profile in its own units. */
export interface InstprmRead {
  /** U, V, W (deg² of FWHM_G²) and X, Y (deg of FWHM_L), as in the Rietveld step. */
  profile: { u: number; v: number; w: number; x: number; y: number; shl: number };
  polarisation: number;
  kAlpha1: number | null;
  kAlpha2: number | null;
  ratio: number | null;
  zero: number;
  /** Plain-language notes on what could not be carried over. */
  notes: string[];
}

/**
 * Reads a GSAS-II .instprm file (laboratory constant-wavelength X-ray, Type PXC) and converts its
 * profile to this site's units, the inverse of tchExact: H_G² = 8 ln 2 · σ² / 10⁴ (deg²) and
 * H_L = γ / 100 (deg), and SH/L (axial divergence, fcj.ts) as it is. Values are name:value pairs separated by new lines or ";"; # lines are
 * comments. Returns an error message when the file is not a usable X-ray .instprm.
 */
export function readInstprm(text: string): InstprmRead | { error: string } {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    for (const item of line.split(';')) {
      const at = item.indexOf(':');
      if (at > 0) values.set(item.slice(0, at).trim(), item.slice(at + 1).trim());
    }
  }
  const type = values.get('Type') ?? '';
  if (!type.startsWith('PX'))
    return {
      error:
        type === ''
          ? 'This does not look like a GSAS-II .instprm file (no Type line).'
          : `This .instprm file is for ${type} data; only laboratory X-ray (PXC) files can be used here.`,
    };
  const number = (key: string) => {
    const v = Number(values.get(key));
    return values.has(key) && Number.isFinite(v) ? v : null;
  };
  const u = number('U');
  const v = number('V');
  const w = number('W');
  const x = number('X');
  const y = number('Y');
  if (u === null || v === null || w === null || x === null || y === null)
    return { error: 'The .instprm file lacks one of U, V, W, X, Y.' };
  const notes: string[] = [];
  const z = number('Z') ?? 0;
  if (z !== 0)
    notes.push(`Z = ${z} (a constant Lorentzian width) is not modelled here and was left out.`);
  // GSAS-II computes every laboratory profile with SH/L of at least 0.002 (see instprm above).
  const given = number('SH/L') ?? 0.002;
  const shl = Math.max(given, 0.002);
  if (given < 0.002)
    notes.push(
      `SH/L = ${given} was raised to 0.002, the smallest value GSAS-II uses, so the profile is the one GSAS-II calculates.`,
    );
  const g = LN2_8 / 1e4;
  return {
    profile: { u: u * g, v: v * g, w: w * g, x: x / 100, y: y / 100, shl },
    polarisation: number('Polariz.') ?? 0.5,
    kAlpha1: number('Lam1') ?? number('Lam'),
    kAlpha2: number('Lam2'),
    ratio: number('I(L2)/I(L1)'),
    zero: number('Zero') ?? 0,
    notes,
  };
}

/**
 * The stored structure with the refined atoms when there are any: positions, occupancy and
 * U_iso = B / (8π²) (B and U in Å²), or the refined U_ij (Å²). A dopant refined on a site
 * becomes a second atom at the same place, the two sharing the occupancy as 1 − x and x.
 */
export function refinedStructure(
  structure: StoredStructure,
  fit: RietveldPhaseResult | undefined,
): StoredStructure {
  if (!fit?.atoms) return structure;
  return {
    ...structure,
    atoms: structure.atoms.flatMap((atom, i) => {
      const r = fit.atoms?.[i];
      if (!r) return [atom];
      const refined: StoredAtom = {
        ...atom,
        x: r.x.map((c) => c.value) as [number, number, number],
        occupancy: r.occupancy.value,
        uIso: r.u ? null : Number.isFinite(r.b.value) ? r.b.value / (8 * Math.PI ** 2) : atom.uIso,
        uAniso: r.u
          ? (r.u.map((c) => c.value) as [number, number, number, number, number, number])
          : atom.uAniso,
      };
      if (!r.substitute) return [refined];
      const x = r.substitute.fraction.value;
      return [
        { ...refined, occupancy: refined.occupancy * (1 - x) },
        {
          ...refined,
          label: dopantLabel(atom.label, r.substitute.element),
          element: r.substitute.element,
          occupancy: refined.occupancy * x,
        },
      ];
    }),
  };
}

/** Label of the dopant atom written on a site, for example "Co_Zn1". */
export const dopantLabel = (site: string, element: string) => `${element}_${site}`;
