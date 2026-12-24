/*
 * How well each observed integrated intensity is known. Rietveld's partition (and the Le Bail
 * extraction) gives every reflection a share of the observed counts in proportion to its
 * calculated profile, but not an uncertainty, and overlapping reflections share the same counts.
 *
 * Standard uncertainty: the net pattern is written as y_i = Σ_r I_r p_r(i), p_r the profile of
 * reflection r (Kα1 and Kα2 together) with Σ_i p_r(i) = 1. Weighted least squares for the I_r has
 * the normal matrix A_rs = Σ_i w_i p_r(i) p_s(i), w_i = 1/var(y_i) (as in a Pawley fit,
 * G. S. Pawley, J. Appl. Cryst. 14 (1981) 357–361). A is singular for reflections that coincide,
 * so each I_r also gets the prior I_r ± τ_r, τ_r = max(I_r, median I): the data alone cannot say
 * more about a hidden reflection than that it is of ordinary size. The uncertainty is then
 *
 *   σ(I_r) = √[ (A + diag(1/τ²))⁻¹ ]_rr
 *
 * An isolated reflection gets its counting uncertainty; two coinciding ones get about their own
 * size, although their sum is known well. The background and profile are taken as exact.
 *
 * Isolation: Σ_i p_r(i) · y_r(i)/y_calc(i), the share of the net pattern under reflection r that
 * is its own; 1 for a reflection on its own and 1/2 for two equal ones that coincide.
 */

/** One reflection's calculated intensity at the points start, start + 1, … */
export interface ReflectionProfile {
  start: number;
  values: Float64Array;
}

export interface PartitionQuality {
  /** Standard uncertainty of the summed intensity, in the units of the profile values. */
  su: Float64Array;
  /** Share of the net pattern under the reflection that is its own (0 to 1). */
  isolation: Float64Array;
}

/** Above this many reflections only the diagonal of A is used, to keep the time short. */
const MAX_REFLECTIONS = 3000;

/** Adds two profiles (for example Kα1 and Kα2 of one reflection) on their common range. */
export function mergeProfiles(parts: readonly ReflectionProfile[]): ReflectionProfile {
  const used = parts.filter((p) => p.values.length > 0);
  if (used.length === 0) return { start: 0, values: new Float64Array(0) };
  const start = Math.min(...used.map((p) => p.start));
  const end = Math.max(...used.map((p) => p.start + p.values.length));
  const values = new Float64Array(end - start);
  for (const p of used)
    p.values.forEach((v, i) => {
      const at = p.start - start + i;
      values[at] = (values[at] as number) + v;
    });
  return { start, values };
}

/**
 * Uncertainty and isolation of every reflection of the pattern (all phases together, because they
 * share the counts). `variance` is var(y) of each point.
 */
export function partitionQuality(
  profiles: readonly ReflectionProfile[],
  variance: ArrayLike<number>,
): PartitionQuality {
  const n = profiles.length;
  const su = new Float64Array(n).fill(NaN);
  const isolation = new Float64Array(n).fill(NaN);
  const sums = profiles.map((p) => p.values.reduce((s, v) => s + v, 0));
  const order = profiles
    .map((_, r) => r)
    .filter((r) => (sums[r] as number) > 0)
    .sort(
      (a, b) => (profiles[a] as ReflectionProfile).start - (profiles[b] as ReflectionProfile).start,
    );
  if (order.length === 0) return { su, isolation };
  const net = new Float64Array(variance.length);
  for (const r of order) {
    const { start, values } = profiles[r] as ReflectionProfile;
    values.forEach((v, i) => (net[start + i] = (net[start + i] as number) + v));
  }
  for (const r of order) {
    const { start, values } = profiles[r] as ReflectionProfile;
    let own = 0;
    values.forEach((v, i) => {
      if (v > 0) own += (v * v) / (net[start + i] as number);
    });
    isolation[r] = own / (sums[r] as number);
  }
  const sorted = order.map((r) => sums[r] as number).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] as number;

  // Lower triangle of A + diag(1/τ²) by rows, each from its first non-zero column.
  const m = order.length;
  const diagonalOnly = m > MAX_REFLECTIONS;
  const rows: Float64Array[] = [];
  const first = new Int32Array(m);
  for (let a = 0; a < m; a++) {
    const r = order[a] as number;
    const p = profiles[r] as ReflectionProfile;
    const overlap = (b: number) => {
      const q = profiles[order[b] as number] as ReflectionProfile;
      const lo = Math.max(p.start, q.start);
      const hi = Math.min(p.start + p.values.length, q.start + q.values.length);
      let s = 0;
      for (let i = lo; i < hi; i++)
        s +=
          ((p.values[i - p.start] as number) * (q.values[i - q.start] as number)) /
          Math.max(variance[i] as number, 1e-12);
      return s / ((sums[r] as number) * (sums[order[b] as number] as number));
    };
    let from = a;
    if (!diagonalOnly)
      for (let b = 0; b < a; b++) {
        const q = profiles[order[b] as number] as ReflectionProfile;
        if (q.start + q.values.length > p.start) {
          from = b;
          break;
        }
      }
    first[a] = from;
    const row = new Float64Array(a - from + 1);
    for (let b = from; b <= a; b++) row[b - from] = overlap(b);
    const tau = Math.max(sums[r] as number, median);
    row[a - from] = (row[a - from] as number) + 1 / (tau * tau);
    rows.push(row);
  }
  // Cholesky factor L in place, then σ²_r = |L⁻¹ e_r|².
  for (let a = 0; a < m; a++) {
    const row = rows[a] as Float64Array;
    const fa = first[a] as number;
    for (let b = fa; b <= a; b++) {
      const other = rows[b] as Float64Array;
      const fb = first[b] as number;
      let s = row[b - fa] as number;
      for (let c = Math.max(fa, fb); c < b; c++)
        s -= (row[c - fa] as number) * (other[c - fb] as number);
      row[b - fa] = b === a ? Math.sqrt(Math.max(s, 1e-300)) : s / (other[b - fb] as number);
    }
  }
  const z = new Float64Array(m);
  for (let a = 0; a < m; a++) {
    z.fill(0, a);
    let total = 0;
    let idle = 0;
    for (let b = a; b < m && idle < 50; b++) {
      const row = rows[b] as Float64Array;
      const fb = first[b] as number;
      let s = b === a ? 1 : 0;
      for (let c = Math.max(a, fb); c < b; c++) s -= (row[c - fb] as number) * (z[c] as number);
      z[b] = s / (row[b - fb] as number);
      const add = (z[b] as number) ** 2;
      total += add;
      // The rows are sorted along 2θ: once nothing more is added the rest is out of reach.
      idle = add < 1e-12 * total ? idle + 1 : 0;
    }
    su[order[a] as number] = Math.sqrt(total);
  }
  return { su, isolation };
}
