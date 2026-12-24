/*
 * Differential evolution, a global search for the lowest value of a function inside a box
 * (R. Storn and K. Price, J. Global Optim. 11 (1997) 341). Strategy best/1/bin: each trial is the
 * best member plus F times the difference of two random members, mixed with the old member with
 * crossover 0.7; F is drawn anew between 0.5 and 1 in each generation.
 */

export interface EvolutionOptions {
  /** Repeatable random numbers in [0, 1). */
  random: () => number;
  /** Members; at least 8. */
  population: number;
  generations: number;
  /** Included in the first generation. */
  start?: readonly number[];
  /** Called after each generation; returning false stops the search. */
  onGeneration?: (generation: number, best: number) => boolean | undefined;
}

export function differentialEvolution(
  cost: (p: Float64Array) => number,
  lower: readonly number[],
  upper: readonly number[],
  options: EvolutionOptions,
): { parameters: Float64Array; cost: number } {
  const { random, generations, start, onGeneration } = options;
  const m = lower.length;
  const size = Math.max(8, options.population);
  const lo = (j: number) => lower[j] as number;
  const span = (j: number) => (upper[j] as number) - (lower[j] as number);
  // Latin hypercube start: every parameter covers its whole range evenly.
  const order = Array.from({ length: m }, () => {
    const a = Array.from({ length: size }, (_, i) => i);
    for (let i = size - 1; i > 0; i--) {
      const k = Math.floor(random() * (i + 1));
      [a[i], a[k]] = [a[k] as number, a[i] as number];
    }
    return a;
  });
  const members = Array.from({ length: size }, (_, i) =>
    Float64Array.from({ length: m }, (_, j) =>
      i === 0 && start
        ? Math.min(upper[j] as number, Math.max(lo(j), start[j] as number))
        : lo(j) + (span(j) * (((order[j] as number[])[i] as number) + random())) / size,
    ),
  );
  const costs = members.map((p) => finite(cost(p)));
  let best = costs.indexOf(Math.min(...costs));
  for (let g = 0; g < generations; g++) {
    const f = 0.5 + 0.5 * random();
    for (let i = 0; i < size; i++) {
      const a = members[Math.floor(random() * size)] as Float64Array;
      const b = members[Math.floor(random() * size)] as Float64Array;
      const old = members[i] as Float64Array;
      const top = members[best] as Float64Array;
      const always = Math.floor(random() * m);
      const trial = old.map((v, j) => {
        if (j !== always && random() > 0.7) return v;
        const t = (top[j] as number) + f * ((a[j] as number) - (b[j] as number));
        // Outside the box: a random point between the old member and the bound it crossed.
        if (t < lo(j)) return lo(j) + random() * (v - lo(j));
        if (t > (upper[j] as number)) return v + random() * ((upper[j] as number) - v);
        return t;
      });
      const c = finite(cost(trial));
      if (c <= (costs[i] as number)) {
        members[i] = trial;
        costs[i] = c;
        if (c < (costs[best] as number)) best = i;
      }
    }
    if (onGeneration?.(g + 1, costs[best] as number) === false) break;
    const mean = costs.reduce((s, v) => s + v, 0) / size;
    if (mean - (costs[best] as number) <= 1e-4 * Math.abs(costs[best] as number)) break;
  }
  return { parameters: members[best] as Float64Array, cost: costs[best] as number };
}

const finite = (v: number) => (Number.isFinite(v) ? v : Number.MAX_VALUE);
