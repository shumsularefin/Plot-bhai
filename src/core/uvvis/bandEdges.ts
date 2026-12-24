/*
 * Rough band edge positions of a semiconductor from the electronegativity of its atoms:
 * M. A. Butler and D. S. Ginley, "Prediction of flatband potentials at semiconductor-electrolyte
 * interfaces from atomic electronegativities", J. Electrochem. Soc. 125 (1978) 228,
 * doi:10.1149/1.2131419, as used for oxide and sulfide minerals by Y. Xu and M. A. A. Schoonen,
 * Am. Mineral. 85 (2000) 543, doi:10.2138/am-2000-0416.
 *   X = (Π χᵢ^nᵢ)^(1/Σnᵢ)     geometric mean of the absolute electronegativities χ of the atoms, eV
 *   E_CB = X − E_e − Eg/2      conduction band edge, V against the normal hydrogen electrode (NHE)
 *   E_VB = E_CB + Eg           valence band edge
 * with E_e = 4.5 eV, the energy of a free electron on the hydrogen scale. The atomic χ are Pearson's
 * (data/uvvis/electronegativity.json).
 */

/** Energy of a free electron on the hydrogen scale, eV. */
export const HYDROGEN_SCALE_EV = 4.5;

/** Potentials of water reduction and oxidation at pH 0, V vs NHE. */
export const WATER_POTENTIALS = { hydrogen: 0, oxygen: 1.23 } as const;

export type CompoundElectronegativity =
  { ok: true; chiEv: number } | { ok: false; missing: string[] };

/**
 * Geometric mean of the atomic electronegativities, weighted by the atom counts (eV), or the
 * elements that have no value in the table. Never guesses a missing element.
 */
export function compoundElectronegativity(
  counts: Readonly<Record<string, number>>,
  table: Readonly<Record<string, number>>,
): CompoundElectronegativity {
  const atoms = Object.entries(counts).filter(([, n]) => n > 0);
  const missing = atoms.map(([element]) => element).filter((e) => table[e] === undefined);
  if (missing.length > 0 || atoms.length === 0) return { ok: false, missing };
  let sum = 0;
  let total = 0;
  for (const [element, n] of atoms) {
    sum += n * Math.log(table[element] as number);
    total += n;
  }
  return { ok: true, chiEv: Math.exp(sum / total) };
}

export interface BandEdges {
  /** Conduction and valence band edges, V vs NHE. */
  conductionV: number;
  valenceV: number;
}

/** Band edges from X and Eg (both in eV), equations above. */
export function bandEdges(chiEv: number, egEv: number): BandEdges {
  const conductionV = chiEv - HYDROGEN_SCALE_EV - egEv / 2;
  return { conductionV, valenceV: conductionV + egEv };
}
