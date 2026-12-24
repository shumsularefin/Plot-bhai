/*
 * Protein secondary structure from the amide I band (1700 to 1600 cm⁻¹, mostly C=O stretching): the band
 * is fitted with one component per second-derivative minimum, each component is assigned to the
 * structure whose listed mean frequency is nearest, and the share of each structure is its share of the
 * fitted area. Frequencies: J. Kong and S. Yu, Acta Biochim. Biophys. Sin. 39 (2007) 549,
 * doi:10.1111/j.1745-7270.2007.00320.x, Table 2 (H₂O from Dong et al., D₂O from Susi et al.). The method
 * assumes that every structure absorbs equally strongly.
 */

export type Structure = 'helix' | 'sheet' | 'turn' | 'random' | 'helix310';
export type AmideSolvent = 'h2o' | 'd2o';

export const STRUCTURE_NAMES: Record<Structure, string> = {
  helix: 'α-helix',
  sheet: 'β-sheet',
  turn: 'β-turn',
  random: 'Random (unordered)',
  helix310: '3₁₀ helix',
};

/** Mean component frequencies, cm⁻¹ (Table 2 of Kong and Yu). */
export const AMIDE_TABLE: Record<AmideSolvent, readonly (readonly [number, Structure])[]> = {
  h2o: [
    [1624, 'sheet'],
    [1627, 'sheet'],
    [1633, 'sheet'],
    [1638, 'sheet'],
    [1642, 'sheet'],
    [1648, 'random'],
    [1656, 'helix'],
    [1663, 'helix310'],
    [1667, 'turn'],
    [1675, 'turn'],
    [1680, 'turn'],
    [1685, 'turn'],
    [1691, 'sheet'],
    [1696, 'sheet'],
  ],
  d2o: [
    [1624, 'sheet'],
    [1631, 'sheet'],
    [1637, 'sheet'],
    [1641, 'helix310'],
    [1645, 'random'],
    [1653, 'helix'],
    [1663, 'turn'],
    [1671, 'turn'],
    [1675, 'sheet'],
    [1683, 'turn'],
    [1689, 'turn'],
    [1694, 'turn'],
  ],
};

export const AMIDE_RANGE: readonly [number, number] = [1600, 1700];

/** A component further than this from every listed frequency is not assigned, cm⁻¹ (own choice). */
const REACH_CM = 5;

/** The structure whose listed frequency is nearest, or null outside the table. */
export function assignAmide(cm: number, solvent: AmideSolvent): Structure | null {
  let best: Structure | null = null;
  let distance = REACH_CM;
  for (const [at, structure] of AMIDE_TABLE[solvent]) {
    const d = Math.abs(at - cm);
    if (d <= distance && (best === null || d < distance)) {
      best = structure;
      distance = d;
    }
  }
  return best;
}

export interface StructureShare {
  /** Null for components outside the table (side chains, aggregates or an artefact). */
  structure: Structure | null;
  percent: number;
  /** From the area uncertainties of the fit, taken as independent; NaN when they are unknown. */
  sigma: number;
  centres: number[];
}

/** Shares of the fitted amide I area per structure, percent, largest first. */
export function structureShares(
  bands: readonly { center: number; area: number; areaSigma: number }[],
  solvent: AmideSolvent,
): StructureShare[] {
  const total = bands.reduce((s, b) => s + b.area, 0);
  if (!(total > 0)) return [];
  const groups = new Map<Structure | null, { area: number; variance: number; centres: number[] }>();
  const variance = bands.reduce((s, b) => s + b.areaSigma ** 2, 0);
  for (const b of bands) {
    const key = assignAmide(b.center, solvent);
    const g = groups.get(key) ?? { area: 0, variance: 0, centres: [] };
    g.area += b.area;
    g.variance += b.areaSigma ** 2;
    g.centres.push(b.center);
    groups.set(key, g);
  }
  return [...groups]
    .map(([structure, g]) => {
      const f = g.area / total;
      return {
        structure,
        percent: 100 * f,
        // σ² of f = S/T with T = S + rest: ((1 − f)² σ²_S + f² σ²_rest)/T².
        sigma:
          (100 * Math.sqrt((1 - f) ** 2 * g.variance + f ** 2 * (variance - g.variance))) / total,
        centres: g.centres.sort((p, q) => p - q),
      };
    })
    .sort((p, q) => q.percent - p.percent);
}
