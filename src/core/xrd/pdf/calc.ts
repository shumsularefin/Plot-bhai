import {
  expandAtoms,
  reciprocalMetric,
  xrayScattering,
  type Cell,
  type Crystal,
  type FormFactors,
} from '../reference/powder';
import {
  cellFromParameters,
  parametersFromCell,
  cellVolume,
  type CellKind,
} from '../rietveld/cell';
import { directMetric } from '../structure/geometry';
import { lorchWindow } from './reduce';

/*
 * G(r) of a crystal in real space, as in PDFfit2/PDFgui (C. L. Farrow et al., J. Phys.: Condens.
 * Matter 19 (2007) 335219): each pair of atoms is a Gaussian of variance U_i + U_j at its
 * distance, narrowed at short distances by 1 − δ2/r², times the damping exp(−(r Qdamp)²/2) of
 * the instrument and the shape of a spherical particle, then limited to the measured Q range.
 */

/** Pairs at one distance: fractional difference vector, weight and the two elements. */
export interface PairList {
  /** h, k, l of the difference vector for each group. */
  vectors: Float64Array;
  weights: Float64Array;
  /** Index into `elements` of both atoms. */
  first: Uint8Array;
  second: Uint8Array;
  elements: string[];
  /** Atoms per cell. */
  atoms: number;
}

/** More pairs than this take too long; the range has to be shortened. */
export const MAX_PAIRS = 3_000_000;

/** Counts the pairs a calculation to `rmax` needs. */
export function pairEstimate(crystal: Crystal, rmax: number): number {
  const density = expandAtoms(crystal).length / cellVolume(crystal.cell);
  return (crystal.atoms.length * density * 4 * Math.PI * rmax ** 3) / 3;
}

/** All pairs up to rmax, with equal ones joined so that they stay equal when the cell changes. */
export function listPairs(
  crystal: Crystal,
  kind: CellKind,
  factors: FormFactors,
  rmax: number,
): PairList {
  const { cell } = crystal;
  const elements = [...new Set(crystal.atoms.map((a) => a.element))];
  const f = elements.map((e) => {
    const table = factors[e];
    return table ? xrayScattering(table, 0) : 0;
  });
  const orbits = crystal.atoms.map((atom) => expandAtoms({ ...crystal, atoms: [atom] }));
  const all = orbits.flat();
  const atoms = all.reduce((sum, s) => sum + s.occupancy, 0);
  const meanF =
    all.reduce((sum, s) => sum + s.occupancy * (f[elements.indexOf(s.element)] as number), 0) /
    atoms;
  const g = directMetric(cell);
  // A second cell with every free parameter changed differently tells accidental equals apart.
  const other = directMetric(
    cellFromParameters(
      kind,
      parametersFromCell(kind, cell).map((v, i) => v * (1 + 0.0137 * Math.SQRT2 ** i)),
      cell,
    ),
  );
  const star = reciprocalMetric(cell);
  const reach = [0, 4, 8].map((i) => rmax * Math.sqrt(star[i] as number));
  const square = (m: readonly number[], x: number, y: number, z: number) =>
    (m[0] as number) * x * x +
    (m[4] as number) * y * y +
    (m[8] as number) * z * z +
    2 * ((m[1] as number) * x * y + (m[2] as number) * x * z + (m[5] as number) * y * z);
  const groups = new Map<
    string,
    { v: [number, number, number]; w: number; a: number; b: number }
  >();
  for (const orbit of orbits) {
    const from = orbit[0];
    if (!from) continue;
    const a = elements.indexOf(from.element);
    const own = (orbit.length * from.occupancy * (f[a] as number)) / (atoms * meanF ** 2);
    for (const to of all) {
      const b = elements.indexOf(to.element);
      const w = own * to.occupancy * (f[b] as number);
      const d = to.x.map((v, i) => v - (from.x[i] as number)) as [number, number, number];
      const range = (i: number): [number, number] => [
        Math.ceil(-(reach[i] as number) - (d[i] as number)),
        Math.floor((reach[i] as number) - (d[i] as number)),
      ];
      const [h0, h1] = range(0);
      const [k0, k1] = range(1);
      const [l0, l1] = range(2);
      for (let h = h0; h <= h1; h++)
        for (let k = k0; k <= k1; k++)
          for (let l = l0; l <= l1; l++) {
            const [x, y, z] = [h + d[0], k + d[1], l + d[2]];
            const r2 = square(g, x, y, z);
            if (r2 > rmax * rmax || r2 < 1e-4) continue;
            const key = `${Math.min(a, b)},${Math.max(a, b)},${Math.sqrt(r2).toFixed(5)},${Math.sqrt(square(other, x, y, z)).toFixed(5)}`;
            const group = groups.get(key);
            if (group) group.w += w;
            else groups.set(key, { v: [x, y, z], w, a, b });
          }
    }
  }
  const list = [...groups.values()];
  return {
    vectors: Float64Array.from(list.flatMap((p) => p.v)),
    weights: Float64Array.from(list, (p) => p.w),
    first: Uint8Array.from(list, (p) => p.a),
    second: Uint8Array.from(list, (p) => p.b),
    elements,
    atoms,
  };
}

/** Sum of the pair peaks minus 4πrρ₀, at r = dr, 2dr, …, n·dr. U per element, Å². */
export function bareG(
  pairs: PairList,
  cell: Cell,
  u: readonly number[],
  delta2: number,
  dr: number,
  n: number,
): Float64Array {
  const g = new Float64Array(n);
  const m = directMetric(cell);
  const { vectors, weights, first, second } = pairs;
  for (let p = 0; p < weights.length; p++) {
    const x = vectors[3 * p] as number;
    const y = vectors[3 * p + 1] as number;
    const z = vectors[3 * p + 2] as number;
    const r2 =
      m[0] * x * x + m[4] * y * y + m[8] * z * z + 2 * (m[1] * x * y + m[2] * x * z + m[5] * y * z);
    const r = Math.sqrt(r2);
    const loose = (u[first[p] as number] as number) + (u[second[p] as number] as number);
    const variance = Math.max(1e-5, loose * (1 - delta2 / r2));
    const sigma = Math.sqrt(variance);
    const height = (weights[p] as number) / (r * sigma * Math.sqrt(2 * Math.PI));
    const from = Math.max(1, Math.ceil((r - 6 * sigma) / dr));
    const to = Math.min(n, Math.floor((r + 6 * sigma) / dr));
    for (let i = from; i <= to; i++) {
      const d = i * dr - r;
      g[i - 1] = (g[i - 1] as number) + height * Math.exp((-d * d) / (2 * variance));
    }
  }
  const slope = (4 * Math.PI * pairs.atoms) / cellVolume(cell);
  return g.map((v, i) => v - slope * (i + 1) * dr);
}

/** Damping of the instrument and the shape function of a sphere of diameter D (Å), or none. */
export function envelope(r: number, qdamp: number, diameter: number | null): number {
  const damp = Math.exp(-((r * qdamp) ** 2) / 2);
  if (diameter === null) return damp;
  const x = r / diameter;
  return x >= 1 ? 0 : damp * (1 - 1.5 * x + 0.5 * x ** 3);
}

/** Limits G(r) to the measured Q range: ∫W cos(Qx)dQ on x = 0, dr, 2dr, … */
export function rangeKernel(
  q: { qmin: number; qmax: number; lorch: boolean },
  dr: number,
  n: number,
): Float64Array {
  const table = new Float64Array(2 * n + 1);
  if (!q.lorch)
    return table.map((_, i) => {
      const x = i * dr;
      return i === 0 ? q.qmax - q.qmin : (Math.sin(q.qmax * x) - Math.sin(q.qmin * x)) / x;
    });
  // Simpson's rule with at least 12 points to a period of the fastest cosine.
  const steps = 2 * Math.ceil((6 * (q.qmax - q.qmin) * 2 * n * dr) / (2 * Math.PI) + 50);
  const h = (q.qmax - q.qmin) / steps;
  for (let j = 0; j <= steps; j++) {
    const at = q.qmin + j * h;
    const w =
      ((j === 0 || j === steps ? 1 : j % 2 === 1 ? 4 : 2) * h * lorchWindow(at, q.qmax)) / 3;
    const twice = 2 * Math.cos(at * dr);
    let before = Math.cos(at * dr);
    let now = 1;
    for (let i = 0; i < table.length; i++) {
      table[i] = (table[i] as number) + w * now;
      const next = twice * now - before;
      before = now;
      now = next;
    }
  }
  return table;
}

/** Applies the Q range to G on r = dr … n·dr and returns the first `out` points. */
export function limitRange(
  g: Float64Array,
  kernel: Float64Array,
  dr: number,
  out: number,
): Float64Array {
  const n = g.length;
  const result = new Float64Array(out);
  for (let i = 1; i <= out; i++) {
    let sum = 0;
    for (let j = 1; j <= n; j++)
      sum +=
        (g[j - 1] as number) * ((kernel[Math.abs(i - j)] as number) - (kernel[i + j] as number));
    result[i - 1] = (sum * dr) / Math.PI;
  }
  return result;
}

/** Extra range needed so that ripples from peaks beyond rmax are right, Å. */
export const rippleMargin = (qmax: number): number => (12 * Math.PI) / qmax;
