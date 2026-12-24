/*
 * CIF of a refined structure: a powder CIF (CIF 1.1 with the core and powder dictionaries of the
 * IUCr, International Tables Vol. G) holding the cell, the atoms and the bonds with their standard
 * uncertainties, the agreement indices, the reflection list and the refined pattern, so that a
 * structure viewer, checkCIF or a database can read it.
 *
 *   U_iso = B / (8π²); an overall B refined for the phase is added to every atom.
 *   Density D = Z M / (N_A V), F(000) = Σ_atoms f(0).
 */

import type { Cell, FormFactor, FormFactors } from '../reference/powder';
import { cellComposition, expandAtoms, xrayScattering } from '../reference/powder';
import { parseSymop } from '../reference/symmetry';
import type { StoredAtom, StoredStructure } from '../reference/types';
import type { Estimate, RietveldPhaseResult, RietveldResult } from '../rietveld/refine';
import { cellMass } from '../rietveld/refine';
import { withUncertainty } from '../rietveld/report';
import { covalentLimit, findBonds, symmetryCode } from '../structure/bonds';
import { effectiveStructure, type StructureFactorList } from '../structure/structureFactors';
import { dopantLabel, quoteCif, refinedStructure } from './gsas';

const EIGHT_PI2 = 8 * Math.PI ** 2;
const AVOGADRO = 0.602214076; // N_A × 10⁻²⁴: g/mol per Å³ to g/cm³

/** Radiation as CIF names it. */
export interface CifRadiation {
  /** For example "Cu". */
  anode: string;
  kAlpha1: number;
  /** Kα2 wavelength and its intensity relative to Kα1, or null when only Kα1 was used. */
  kAlpha2: { wavelength: number; ratio: number } | null;
}

export interface RefinementCifInput {
  name: string;
  formula: string;
  spaceGroup: { hm: string; number: number };
  crystalSystem: string;
  /** The structure the refinement started from (its operators and atom list). */
  structure: StoredStructure;
  phase: RietveldPhaseResult;
  result: RietveldResult;
  radiation: CifRadiation;
  factors: FormFactors;
  /** Atomic weights (g/mol) and covalent radii (Å) by element. */
  weights: Readonly<Record<string, number>>;
  radii: Readonly<Record<string, number>>;
  /** Å added to the sum of the covalent radii for the bond list. */
  bondTolerance: number;
  /** Observed and calculated structure factors, when they could be made. */
  factorsList: StructureFactorList | null;
  /** Site and build, for example "Plot Bhai 1.2 (abc123)". */
  software: string;
  /** Methods sentences for _refine_special_details. */
  methods: string;
  /** Where the starting structure came from. */
  source: string;
  /** ISO date, for example "2026-12-23". */
  date: string;
  capillary: boolean;
}

/** A refined value as CIF writes it, "4.7589(3)"; a fixed one without brackets. */
export function cifEstimate(e: Estimate, decimals = 5): string {
  if (!Number.isFinite(e.value)) return '?';
  if (!e.refined || !(e.esd > 0) || !Number.isFinite(e.esd)) {
    const text = Number(e.value.toFixed(decimals + 1)).toString();
    return text === '-0' ? '0' : text;
  }
  return withUncertainty(e.value, e.esd, decimals);
}

/** Free text as a CIF text field; a line cannot start with a semicolon inside it. */
const textField = (text: string) => {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      if (line && line.length + word.length + 1 > 78) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return `;\n${lines.map((l) => (l.startsWith(';') ? ` ${l}` : l)).join('\n')}\n;`;
};

/** CIF 1.1 allows ASCII only: common scientific characters are spelled out. */
export function asciiText(text: string): string {
  const names: Record<string, string> = {
    Å: 'A',
    α: 'alpha',
    β: 'beta',
    γ: 'gamma',
    η: 'eta',
    θ: 'theta',
    λ: 'lambda',
    μ: 'mu',
    µ: 'mu',
    π: 'pi',
    σ: 'sigma',
    χ: 'chi',
    φ: 'phi',
    ρ: 'rho',
    Σ: 'sum ',
    Δ: 'Delta ',
    '×': 'x',
    '·': '*',
    '−': '-',
    '–': '-',
    '—': '-',
    '°': ' deg',
    '±': '+/-',
    '≥': '>=',
    '≤': '<=',
    '√': 'sqrt',
    '’': "'",
    '‘': "'",
    '“': '"',
    '”': '"',
    '′': "'",
    '″': '"',
    '…': '...',
    '²': '^2',
    '³': '^3',
    '⁻': '^-',
    '¹': '1',
    '₁': '1',
    '₂': '2',
    '₃': '3',
    '₄': '4',
    '₀': '0',
    '½': '1/2',
  };
  return text
    .replace(/[^\x20-\x7e\n]/g, (c) => names[c] ?? c)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e\n]/g, '?');
}

/** Formula sum in Hill order from the cell contents, and the number of formula units Z. */
export function formulaSum(contents: Readonly<Record<string, number>>): {
  sum: string;
  z: number;
  counts: Record<string, number>;
} {
  const values = Object.values(contents).filter((n) => n > 0);
  const whole = (z: number) =>
    values.every((v) => Math.abs(v / z - Math.round(v / z)) < 1e-3 && v / z > 0.5);
  let z = 1;
  for (let t = Math.floor(Math.min(...values) + 1e-6); t > 1; t--)
    if (whole(t)) {
      z = t;
      break;
    }
  const counts = Object.fromEntries(
    Object.entries(contents)
      .filter(([, n]) => n > 0)
      .map(([el, n]) => [el, Number((n / z).toFixed(3))]),
  );
  const carbon = 'C' in counts;
  const rank = (el: string) => (carbon && el === 'C' ? 0 : carbon && el === 'H' ? 1 : 2);
  const sum = Object.keys(counts)
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((el) => (counts[el] === 1 ? el : `${el}${counts[el]}`))
    .join(' ');
  return { sum, z, counts };
}

const loop = (tags: string[], rows: string[]) =>
  rows.length > 0 ? ['loop_', ...tags.map((t) => ` ${t}`), ...rows] : [];

/** The atoms as the CIF lists them, a dopant as its own atom, with refined uncertainties. */
function atomRows(input: RefinementCifInput, atoms: readonly StoredAtom[]): string[] {
  const { phase, structure } = input;
  const fixed = (value: number): Estimate => ({ value, esd: 0, refined: false });
  const overall = phase.overallB;
  const source = new Map<string, { index: number; dopant: boolean }>();
  structure.atoms.forEach((atom, index) => {
    source.set(atom.label, { index, dopant: false });
    const sub = phase.atoms?.[index]?.substitute;
    if (sub) source.set(dopantLabel(atom.label, sub.element), { index, dopant: true });
  });
  const crystal = { cell: { a: 1, b: 1, c: 1, alpha: 90, beta: 90, gamma: 90 } };
  const ops = structure.ops.map(parseSymop);
  return atoms.map((atom) => {
    const from = source.get(atom.label);
    const r = from && phase.atoms?.[from.index];
    const x = atom.x.map((value, i) => {
      const e = r?.x[i];
      return cifEstimate(e?.refined ? { ...e, value } : fixed(value));
    });
    let occupancy = r?.occupancy ?? fixed(atom.occupancy);
    if (r?.substitute) {
      const f = r.substitute.fraction;
      const share = from?.dopant ? f.value : 1 - f.value;
      occupancy = {
        value: r.occupancy.value * share,
        esd: Math.hypot(r.occupancy.esd * share, r.occupancy.value * f.esd),
        refined: r.occupancy.refined || f.refined,
      };
    }
    // Overall and atomic B are both refined only in unusual cases; their s.u. add in quadrature.
    const b = r && Number.isFinite(r.b.value) ? r.b : null;
    const uIso: Estimate = {
      value: atom.uIso ?? NaN,
      esd: Math.hypot(b?.esd ?? 0, overall.esd || 0) / EIGHT_PI2,
      refined: Boolean(b?.refined) || overall.refined,
    };
    const multiplicity = expandAtoms({ ...crystal, ops, atoms: [atom] }).length;
    const equivalent = atom.uAniso
      ? { value: equivalentU(atom.uAniso, input.phase), esd: 0, refined: false }
      : uIso;
    return [
      quoteCif(atom.label),
      atom.element,
      ...x,
      cifEstimate(equivalent, 5),
      atom.uAniso ? 'Uani' : 'Uiso',
      cifEstimate(occupancy, 4),
      String(multiplicity),
    ].join(' ');
  });
}

/** U_eq = ⅓ Σ_ij U_ij a*_i a*_j a_i·a_j (R. X. Fischer and E. Tillmanns, Acta Cryst. C44 (1988) 775). */
function equivalentU(u: readonly number[], phase: RietveldPhaseResult): number {
  const cell = cellOf(phase);
  const rad = Math.PI / 180;
  const [ca, cb, cg] = [cell.alpha, cell.beta, cell.gamma].map((v) => Math.cos(v * rad)) as [
    number,
    number,
    number,
  ];
  const v2 = 1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg;
  // a_i a*_i = sin(angle opposite) / √v2; a_i·a_j = a_i a_j cos γ_ij.
  const s = [ca, cb, cg].map((c) => Math.sqrt((1 - c * c) / v2)) as [number, number, number];
  const [u11, u22, u33, u12, u13, u23] = u as [number, number, number, number, number, number];
  return (
    (u11 * s[0] ** 2 +
      u22 * s[1] ** 2 +
      u33 * s[2] ** 2 +
      2 * (u12 * s[0] * s[1] * cg + u13 * s[0] * s[2] * cb + u23 * s[1] * s[2] * ca)) /
    3
  );
}

/** Refined cell as plain numbers. */
export const cellOf = (phase: RietveldPhaseResult): Cell => ({
  a: phase.cell.a.value,
  b: phase.cell.b.value,
  c: phase.cell.c.value,
  alpha: phase.cell.alpha.value,
  beta: phase.cell.beta.value,
  gamma: phase.cell.gamma.value,
});

/** The refined structure with everything the pattern saw: dopants, exact sites and overall B. */
export const finalStructure = (
  structure: StoredStructure,
  phase: RietveldPhaseResult,
): StoredStructure =>
  effectiveStructure(
    cellOf(phase),
    refinedStructure(structure, phase),
    phase.leBail || !Number.isFinite(phase.overallB.value) ? 0 : phase.overallB.value,
  );

/** The complete CIF text of one refined phase. */
export function refinementCif(input: RefinementCifInput): string {
  const { phase, result, radiation, factorsList } = input;
  const { stats } = result;
  const cell = cellOf(phase);
  const structure = finalStructure(input.structure, phase);
  const ops = structure.ops.map(parseSymop);
  const sites = expandAtoms({ cell, ops, atoms: structure.atoms });
  const { sum, z, counts } = formulaSum(cellComposition(sites));
  const mass = cellMass(counts, input.weights);
  const f000 = sites.reduce(
    (s, a) => s + a.occupancy * xrayScattering(input.factors[a.element] as FormFactor, 0),
    0,
  );
  const x = result.x;
  const first = x[0] as number;
  const last = x[x.length - 1] as number;
  const step = (last - first) / (x.length - 1);
  const even = x.every((v, i) => Math.abs(v - (first + i * step)) < 0.01 * step);
  const angles = ['alpha', 'beta', 'gamma'] as const;
  const id = input.name.replace(/[^A-Za-z0-9_-]+/g, '_') || 'phase';

  const lines: string[] = [
    `data_${id}`,
    `_audit_creation_date ${input.date}`,
    `_audit_creation_method ${quoteCif(asciiText(input.software))}`,
    `_pd_block_id ${quoteCif(`${input.date}|${id}`)}`,
    '',
    `_chemical_name_common ${quoteCif(asciiText(input.name))}`,
    `_chemical_formula_sum ${quoteCif(sum)}`,
    ...(mass === null ? [] : [`_chemical_formula_weight ${mass.toFixed(2)}`]),
    '',
    `_space_group_crystal_system ${input.crystalSystem === 'rhombohedral' ? 'trigonal' : input.crystalSystem}`,
    `_space_group_name_H-M_alt ${input.spaceGroup.hm === 'not stated' ? '?' : quoteCif(input.spaceGroup.hm)}`,
    ...(input.spaceGroup.number > 0 ? [`_space_group_IT_number ${input.spaceGroup.number}`] : []),
    ...loop(
      ['_space_group_symop_id', '_space_group_symop_operation_xyz'],
      structure.ops.map((op, i) => `${i + 1} '${op}'`),
    ),
    '',
    ...(['a', 'b', 'c'] as const).map((k) => `_cell_length_${k} ${cifEstimate(phase.cell[k])}`),
    ...angles.map((k) => `_cell_angle_${k} ${cifEstimate(phase.cell[k], 4)}`),
    `_cell_volume ${cifEstimate(phase.volume, 3)}`,
    `_cell_formula_units_Z ${z}`,
    ...(mass === null
      ? []
      : [
          `_exptl_crystal_density_diffrn ${((z * mass) / (AVOGADRO * phase.volume.value)).toFixed(3)}`,
        ]),
    `_exptl_crystal_F_000 ${f000.toFixed(1)}`,
    '',
    '_diffrn_radiation_probe x-ray',
    `_diffrn_radiation_type '${radiation.anode} K\\a${radiation.kAlpha2 ? '' : '~1~'}'`,
    ...loop(
      [
        '_diffrn_radiation_wavelength_id',
        '_diffrn_radiation_wavelength',
        '_diffrn_radiation_wavelength_wt',
      ],
      [
        `1 ${radiation.kAlpha1} 1.0`,
        ...(radiation.kAlpha2
          ? [`2 ${radiation.kAlpha2.wavelength} ${radiation.kAlpha2.ratio}`]
          : []),
      ],
    ),
    `_pd_spec_mounting ${input.capillary ? "'capillary'" : "'flat plate'"}`,
    '',
    ...(result.excluded.length > 0
      ? [
          `_pd_proc_info_excluded_regions '${result.excluded.map(([a, b]) => `${a} to ${b} deg 2theta`).join('; ')}'`,
        ]
      : []),
    `_pd_meas_2theta_range_min ${first}`,
    `_pd_meas_2theta_range_max ${last}`,
    ...(even ? [`_pd_meas_2theta_range_inc ${Number(step.toFixed(6))}`] : []),
    `_pd_proc_ls_prof_R_factor ${stats.rp.toFixed(5)}`,
    `_pd_proc_ls_prof_wR_factor ${stats.rwp.toFixed(5)}`,
    `_pd_proc_ls_prof_wR_expected ${stats.rexp.toFixed(5)}`,
    `_refine_ls_goodness_of_fit_all ${stats.gof.toFixed(3)}`,
    ...(Number.isFinite(phase.rBragg) ? [`_refine_ls_R_I_factor ${phase.rBragg.toFixed(5)}`] : []),
    `_refine_ls_number_parameters ${stats.parameters}`,
    '_refine_ls_structure_factor_coef Inet',
    '_refine_ls_matrix_type full',
    '_refine_special_details',
    textField(
      asciiText(
        `${input.methods}\nStarting structure: ${input.source}. ${
          phase.leBail
            ? 'The phase was fitted in Le Bail mode: only the cell was refined, and the atoms are those of the starting structure.'
            : phase.atoms
              ? 'Values without a standard uncertainty were not refined or are fixed by symmetry.'
              : 'Only the cell was refined; the atoms are those of the starting structure.'
        }`,
      ),
    ),
    '',
    ...loop(
      [
        '_atom_site_label',
        '_atom_site_type_symbol',
        '_atom_site_fract_x',
        '_atom_site_fract_y',
        '_atom_site_fract_z',
        '_atom_site_U_iso_or_equiv',
        '_atom_site_adp_type',
        '_atom_site_occupancy',
        '_atom_site_site_symmetry_multiplicity',
      ],
      atomRows(input, structure.atoms),
    ),
  ];
  const anisotropic = structure.atoms.filter((a) => a.uAniso);
  if (anisotropic.length > 0)
    lines.push(
      ...loop(
        [
          '_atom_site_aniso_label',
          ...['11', '22', '33', '12', '13', '23'].map((k) => `_atom_site_aniso_U_${k}`),
        ],
        anisotropic.map((atom) => {
          const index = structure.atoms.indexOf(atom);
          const r = phase.atoms?.find((_, i) => input.structure.atoms[i]?.label === atom.label);
          return [
            quoteCif(atom.label),
            ...(structure.atoms[index]?.uAniso ?? []).map((value, q) =>
              cifEstimate(
                r?.u?.[q]?.refined
                  ? { ...(r.u[q] as Estimate), value }
                  : { value, esd: 0, refined: false },
              ),
            ),
          ].join(' ');
        }),
      ),
    );

  // Bonds with s.u.; not in Le Bail mode, where the atoms were not tested against the data.
  if (phase.geometry) {
    const geometry = phase.geometry;
    const bonds = findBonds(geometry, covalentLimit(input.radii, input.bondTolerance));
    lines.push(
      '',
      ...loop(
        [
          '_geom_bond_atom_site_label_1',
          '_geom_bond_atom_site_label_2',
          '_geom_bond_distance',
          '_geom_bond_site_symmetry_2',
        ],
        bonds.map((bond) =>
          [
            quoteCif(geometry.atoms[bond.from]?.label ?? '?'),
            quoteCif(geometry.atoms[bond.to]?.label ?? '?'),
            cifEstimate({ value: bond.length, esd: bond.su, refined: bond.su > 0 }, 4),
            symmetryCode(bond.op, bond.n),
          ].join(' '),
        ),
      ),
    );
  }

  if (factorsList && factorsList.rows.length > 0) {
    const ds = factorsList.rows.map((r) => r.d);
    lines.push(
      '',
      `_refine_ls_d_res_high ${Math.min(...ds).toFixed(4)}`,
      `_refine_ls_d_res_low ${Math.max(...ds).toFixed(4)}`,
      `_refine_ls_number_reflns ${factorsList.rows.length}`,
      ...loop(
        [
          '_refln_index_h',
          '_refln_index_k',
          '_refln_index_l',
          '_refln_F_squared_meas',
          '_refln_F_squared_calc',
          '_refln_phase_calc',
          '_refln_d_spacing',
        ],
        factorsList.rows.map((r) =>
          [
            ...r.hkl,
            Number.isFinite(r.sigma) && r.sigma > 0
              ? withUncertainty(r.fo2, r.sigma, 2).replace(' (s.u. not available)', '')
              : r.fo2.toFixed(2),
            r.fc2.toFixed(2),
            r.phase.toFixed(1),
            r.d.toFixed(5),
          ].join(' '),
        ),
      ),
    );
  }
  lines.push(
    '',
    ...loop(
      [
        '_pd_meas_2theta_scan',
        '_pd_meas_intensity_total',
        '_pd_calc_intensity_total',
        '_pd_proc_intensity_bkg_calc',
      ],
      x.map((v, i) =>
        [v, result.observed[i], result.calculated[i], result.background[i]]
          .map((q) => Number((q as number).toFixed(4)))
          .join(' '),
      ),
    ),
    '',
  );
  return lines.join('\n');
}
