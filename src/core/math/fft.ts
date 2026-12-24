/*
 * Fast Fourier transform of complex data in one and three dimensions, for lengths whose prime
 * factors are 2, 3 and 5 (mixed-radix decimation in time, J. W. Cooley and J. W. Tukey, Math.
 * Comput. 19 (1965) 297–301).
 *
 *   X_k = Σ_{j=0}^{n−1} x_j exp(s · 2πi jk / n),   s = −1 or +1, without a factor 1/n.
 */

/** Smallest number ≥ n whose prime factors are 2, 3 and 5. */
export function fftSize(n: number): number {
  for (let m = Math.max(1, Math.ceil(n)); ; m++) {
    let r = m;
    for (const p of [2, 3, 5]) while (r % p === 0) r /= p;
    if (r === 1) return m;
  }
}

/** A transform of one length: twiddle factors and prime factors, reused for every line. */
class Line {
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly factors: number[] = [];
  private readonly n: number;
  /** The five or three values of one butterfly. */
  private readonly a = new Float64Array(5);
  private readonly b = new Float64Array(5);
  constructor(n: number, sign: 1 | -1) {
    this.n = n;
    let r = n;
    for (const p of [5, 3, 2])
      while (r % p === 0) {
        this.factors.push(p);
        r /= p;
      }
    if (r !== 1) throw new Error(`FFT length ${n} has a prime factor above 5`);
    this.cos = Float64Array.from({ length: n }, (_, k) => Math.cos((2 * Math.PI * k) / n));
    this.sin = Float64Array.from({ length: n }, (_, k) => sign * Math.sin((2 * Math.PI * k) / n));
  }

  /** Transforms (re, im) into (outRe, outIm). */
  run(re: Float64Array, im: Float64Array, outRe: Float64Array, outIm: Float64Array): void {
    this.step(this.n, 0, re, im, 0, 1, outRe, outIm, 0);
  }

  private step(
    n: number,
    level: number,
    re: Float64Array,
    im: Float64Array,
    from: number,
    stride: number,
    outRe: Float64Array,
    outIm: Float64Array,
    to: number,
  ): void {
    if (n === 1) {
      outRe[to] = re[from] as number;
      outIm[to] = im[from] as number;
      return;
    }
    const p = this.factors[level] as number;
    const m = n / p;
    for (let q = 0; q < p; q++)
      this.step(m, level + 1, re, im, from + q * stride, stride * p, outRe, outIm, to + q * m);
    // Butterflies: X_{k + jm} = Σ_q w_n^{q(k + jm)} Y_q(k).
    const unit = this.n / n;
    if (p === 2) {
      for (let k = 0; k < m; k++) {
        const c = this.cos[k * unit] as number;
        const s = this.sin[k * unit] as number;
        const lo = to + k;
        const hi = lo + m;
        const x = outRe[hi] as number;
        const y = outIm[hi] as number;
        const u = x * c - y * s;
        const v = x * s + y * c;
        const p0 = outRe[lo] as number;
        const q0 = outIm[lo] as number;
        outRe[lo] = p0 + u;
        outIm[lo] = q0 + v;
        outRe[hi] = p0 - u;
        outIm[hi] = q0 - v;
      }
      return;
    }
    const { a, b } = this;
    for (let k = 0; k < m; k++) {
      for (let q = 0; q < p; q++) {
        const at = to + q * m + k;
        const t = (q * k * unit) % this.n;
        const c = this.cos[t] as number;
        const s = this.sin[t] as number;
        const x = outRe[at] as number;
        const y = outIm[at] as number;
        a[q] = x * c - y * s;
        b[q] = x * s + y * c;
      }
      for (let j = 0; j < p; j++) {
        let sumRe = a[0] as number;
        let sumIm = b[0] as number;
        for (let q = 1; q < p; q++) {
          const t = ((q * j) % p) * (this.n / p);
          const c = this.cos[t] as number;
          const s = this.sin[t] as number;
          sumRe += (a[q] as number) * c - (b[q] as number) * s;
          sumIm += (a[q] as number) * s + (b[q] as number) * c;
        }
        outRe[to + j * m + k] = sumRe;
        outIm[to + j * m + k] = sumIm;
      }
    }
  }
}

export type GridSize = readonly [number, number, number];

/**
 * In-place 3D transforms of one grid. The point (i, j, k) is at index (i · n₂ + j) · n₃ + k.
 */
export class Fft3 {
  readonly size: GridSize;
  private readonly lines: Record<'1' | '-1', Line[]>;
  constructor(size: GridSize) {
    this.size = size;
    this.lines = {
      '1': size.map((n) => new Line(n, 1)),
      '-1': size.map((n) => new Line(n, -1)),
    };
  }

  transform(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
    const [n1, n2, n3] = this.size;
    const strides = [n2 * n3, n3, 1];
    const lines = this.lines[sign === 1 ? '1' : '-1'];
    this.size.forEach((n, axis) => {
      if (n === 1) return;
      const stride = strides[axis] as number;
      const line = lines[axis] as Line;
      const x = new Float64Array(n);
      const y = new Float64Array(n);
      const u = new Float64Array(n);
      const v = new Float64Array(n);
      const [outer, inner, outerStep, innerStep] =
        axis === 0 ? [n2, n3, n3, 1] : axis === 1 ? [n1, n3, n2 * n3, 1] : [n1, n2, n2 * n3, n3];
      for (let p = 0; p < outer; p++)
        for (let q = 0; q < inner; q++) {
          const start = p * outerStep + q * innerStep;
          for (let i = 0; i < n; i++) {
            x[i] = re[start + i * stride] as number;
            y[i] = im[start + i * stride] as number;
          }
          line.run(x, y, u, v);
          for (let i = 0; i < n; i++) {
            re[start + i * stride] = u[i] as number;
            im[start + i * stride] = v[i] as number;
          }
        }
    });
  }
}
