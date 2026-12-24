/**
 * Comparison of several patterns: a common x axis, a map of intensity against pattern, and the
 * difference of two patterns.
 *
 * Axes (Bragg's law, λ = Kα1):  d = λ / (2 sin θ),   Q = 4π sin θ / λ = 2π/d.
 *
 * Map: every pattern is brought to the same evenly spaced columns. A column that holds data points
 * gets their mean (which keeps the area of a peak); a column between two points is interpolated.
 * Columns outside the range of a pattern stay empty (NaN).
 *
 * Difference: B is linearly interpolated at the points of A over the common range and multiplied
 * by the scale k; k = 1, or the least-squares k = ΣAB/ΣB² that makes Σ(A − kB)² smallest.
 */

export type XAxis = 'twoTheta' | 'd' | 'q';

export interface Curve {
  x: Float64Array;
  y: Float64Array;
}

/** The pattern with x in the chosen unit, always ascending. twoTheta in degrees, λ in Å. */
export function onAxis(curve: Curve, axis: XAxis, wavelength: number): Curve {
  if (axis === 'twoTheta') return curve;
  const x: number[] = [];
  const y: number[] = [];
  curve.x.forEach((t, i) => {
    const s = Math.sin((t * Math.PI) / 360);
    if (!(s > 0)) return;
    x.push(axis === 'd' ? wavelength / (2 * s) : (4 * Math.PI * s) / wavelength);
    y.push(curve.y[i] as number);
  });
  if (axis === 'd') {
    x.reverse();
    y.reverse();
  }
  return { x: Float64Array.from(x), y: Float64Array.from(y) };
}

/** Linear interpolation of a curve with ascending x; NaN outside it. */
export function interpolate({ x, y }: Curve, at: number): number {
  const last = x.length - 1;
  if (last < 0 || !(at >= (x[0] as number)) || !(at <= (x[last] as number))) return NaN;
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if ((x[mid] as number) <= at) low = mid;
    else high = mid;
  }
  const [x0, x1] = [x[low] as number, x[high] as number];
  const f = x1 > x0 ? (at - x0) / (x1 - x0) : 0;
  return (y[low] as number) * (1 - f) + (y[high] as number) * f;
}

export interface PatternMap {
  from: number;
  to: number;
  /** One row of `columns` intensities per pattern, in the order given. */
  rows: Float64Array[];
}

/** Brings the patterns to `columns` even steps of x between from and to. */
export function patternMap(
  curves: readonly Curve[],
  from: number,
  to: number,
  columns: number,
): PatternMap {
  const step = (to - from) / columns;
  const rows = curves.map((curve) => {
    const sum = new Float64Array(columns);
    const count = new Uint32Array(columns);
    curve.x.forEach((x, i) => {
      const k = x === to ? columns - 1 : Math.floor((x - from) / step);
      if (k < 0 || k >= columns) return;
      sum[k] = (sum[k] as number) + (curve.y[i] as number);
      count[k] = (count[k] as number) + 1;
    });
    return sum.map((s, k) =>
      count[k] ? s / (count[k] as number) : interpolate(curve, from + (k + 0.5) * step),
    );
  });
  return { from, to, rows };
}

export interface PatternDifference {
  x: Float64Array;
  a: Float64Array;
  /** B on the points of A, times the scale. */
  b: Float64Array;
  difference: Float64Array;
  scale: number;
  /** Σ|A − kB| / Σ|A| over the common range, dimensionless. */
  relative: number;
}

/** A − kB over the common range; null when fewer than two points of A lie inside B. */
export function patternDifference(
  a: Curve,
  b: Curve,
  scaling: 'none' | 'fit',
): PatternDifference | null {
  const x: number[] = [];
  const ya: number[] = [];
  const yb: number[] = [];
  a.x.forEach((v, i) => {
    const other = interpolate(b, v);
    if (Number.isNaN(other)) return;
    x.push(v);
    ya.push(a.y[i] as number);
    yb.push(other);
  });
  if (x.length < 2) return null;
  const dot = (p: number[], q: number[]) => p.reduce((s, v, i) => s + v * (q[i] as number), 0);
  const bb = dot(yb, yb);
  const scale = scaling === 'fit' && bb > 0 ? dot(ya, yb) / bb : 1;
  const difference = Float64Array.from(ya, (v, i) => v - scale * (yb[i] as number));
  const size = ya.reduce((s, v) => s + Math.abs(v), 0);
  return {
    x: Float64Array.from(x),
    a: Float64Array.from(ya),
    b: Float64Array.from(yb, (v) => scale * v),
    difference,
    scale,
    relative: size > 0 ? difference.reduce((s, v) => s + Math.abs(v), 0) / size : NaN,
  };
}
