import { linearModelFit } from '../../math/linearModel';
import { xrayScattering, type FormFactors } from '../reference/powder';
import { cylinderAbsorption } from '../rietveld/sample';

/*
 * From a total scattering pattern to S(Q), F(Q) and G(r) with the ad hoc polynomial correction of
 * P. Juhás, T. Davis, C. L. Farrow and S. J. L. Billinge, J. Appl. Cryst. 46 (2013) 560
 * (arXiv:1211.7126, equations 4 to 10): what the simple corrections leave behind is taken as a
 * slowly changing addition β(Q) to S(Q), fitted as Q·P_n(Q) to F(Q) and taken off. The degree
 * n = r_poly·Q_maxinst/π keeps the error below r_poly; a fractional n is the weighted mean of the
 * fits with the two neighbouring degrees. This is not the program PDFgetX3.
 */

/** The scattering factors used are valid for sinθ/λ below 2 Å⁻¹. */
export const MAX_Q = 8 * Math.PI;

/** Compton wavelength h/(m c), Å (CODATA). */
const COMPTON_A = 0.024263102;

export interface ReduceInput {
  /** Q in Å⁻¹, rising, and the intensity. */
  q: Float64Array;
  intensity: Float64Array;
  /** Pattern of the empty container on its own points, or null. */
  container: { q: Float64Array; intensity: Float64Array } | null;
  containerScale: number;
  /** Atoms per formula unit. */
  composition: Readonly<Record<string, number>>;
  factors: FormFactors;
  wavelengthA: number;
  /** Takes off the polarisation of an unpolarised beam (laboratory tube), (1 + cos²2θ)/2. */
  tube: boolean;
  /** Absorption μR of a capillary; 0 for none. */
  muR: number;
  /** Takes off an approximate Compton part before the polynomial. */
  compton: boolean;
  /** Range of the transform and the end of the polynomial fit, Å⁻¹. */
  qmin: number;
  qmax: number;
  qmaxInst: number;
  rpoly: number;
  lorch: boolean;
  /** Grid of G(r), Å. */
  rmax: number;
  dr: number;
  /** The intensities are counts, so √N gives their uncertainty. */
  counts: boolean;
}

export interface Reduced {
  q: Float64Array;
  /** Normalised intensity per atom, electron units, and the self scattering it should follow. */
  normalised: Float64Array;
  self: Float64Array;
  s: Float64Array;
  /** Q(S − 1) before and after the correction. */
  fRaw: Float64Array;
  f: Float64Array;
  /** Q step at each point, for the integrals. */
  weight: Float64Array;
  r: Float64Array;
  g: Float64Array;
  /** Uncertainty of G from counting statistics alone, or null. */
  gSigma: Float64Array | null;
  /** Degree of the correction, not always a whole number. */
  degree: number;
}

/** Q in Å⁻¹ from 2θ in degrees. */
export const qFromTwoTheta = (twoTheta: number, wavelengthA: number): number =>
  (4 * Math.PI * Math.sin((twoTheta * Math.PI) / 360)) / wavelengthA;

/** ⟨f⟩ and ⟨f²⟩ and an approximate Compton intensity per atom at Q, in electron units. */
export function meanScattering(
  composition: Readonly<Record<string, number>>,
  factors: FormFactors,
  q: number,
): { f: number; f2: number; compton: number } {
  const s2 = (q / (4 * Math.PI)) ** 2;
  let n = 0;
  let f = 0;
  let f2 = 0;
  let compton = 0;
  for (const [element, count] of Object.entries(composition)) {
    const table = factors[element];
    if (!table) continue;
    const v = xrayScattering(table, s2);
    const z = xrayScattering(table, 0);
    n += count;
    f += count * v;
    f2 += count * v * v;
    // Rough: all electrons act alike, each with form factor f/Z (Compton and Allison).
    compton += count * (z - (v * v) / z);
  }
  return { f: f / n, f2: f2 / n, compton: compton / n };
}

/** Linear interpolation on rising points, or NaN outside them. */
export function interpolate(x: Float64Array, y: Float64Array, at: number): number {
  let low = 0;
  let high = x.length - 1;
  if (!(at >= (x[0] as number) - 1e-9 && at <= (x[high] as number) + 1e-9)) return NaN;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if ((x[mid] as number) <= at) low = mid;
    else high = mid;
  }
  const a = x[low] as number;
  const b = x[high] as number;
  const t = b > a ? (at - a) / (b - a) : 0;
  return (y[low] as number) * (1 - t) + (y[high] as number) * t;
}

/** Lorch's window, sin(πQ/Qmax)/(πQ/Qmax) (E. Lorch, J. Phys. C 2 (1969) 229). */
export function lorchWindow(q: number, qmax: number): number {
  const x = (Math.PI * q) / qmax;
  return x < 1e-9 ? 1 : x >= Math.PI ? 0 : Math.sin(x) / x;
}

/** G(r) = (2/π) ∫ F(Q) sin(Qr) dQ from qmin to qmax on r = dr, 2dr, … rmax. */
export function transform(
  q: Float64Array,
  f: Float64Array,
  weight: Float64Array,
  range: { qmin: number; qmax: number; lorch: boolean; rmax: number; dr: number },
  sigma: Float64Array | null = null,
): { r: Float64Array; g: Float64Array; gSigma: Float64Array | null } {
  const n = Math.max(1, Math.round(range.rmax / range.dr));
  const r = Float64Array.from({ length: n }, (_, i) => (i + 1) * range.dr);
  const g = new Float64Array(n);
  const variance = sigma ? new Float64Array(n) : null;
  for (let i = 0; i < q.length; i++) {
    const at = q[i] as number;
    if (at < range.qmin - 1e-9 || at > range.qmax + 1e-9) continue;
    const window = range.lorch ? lorchWindow(at, range.qmax) : 1;
    const amount = (2 / Math.PI) * window * (weight[i] as number);
    const a = amount * (f[i] as number);
    const v = sigma ? (amount * (sigma[i] as number)) ** 2 : 0;
    // sin(Q(k+1)dr) from the two before it.
    const twice = 2 * Math.cos(at * range.dr);
    let before = 0;
    let now = Math.sin(at * range.dr);
    for (let k = 0; k < n; k++) {
      g[k] = (g[k] as number) + a * now;
      if (variance) variance[k] = (variance[k] as number) + v * now * now;
      const next = twice * now - before;
      before = now;
      now = next;
    }
  }
  return { r, g, gSigma: variance ? variance.map(Math.sqrt) : null };
}

/** P_0 … P_n of Legendre at x, a well-behaved basis for the polynomial. */
function legendre(degree: number, x: number): number[] {
  const p = [1, x];
  for (let k = 2; k <= degree; k++)
    p.push(((2 * k - 1) * x * (p[k - 1] as number) - (k - 1) * (p[k - 2] as number)) / k);
  return p.slice(0, degree + 1);
}

/** Q·P_n(Q) fitted to F over qmin … qmaxInst, evaluated at every point, or null. */
function polynomial(
  q: Float64Array,
  f: Float64Array,
  weight: Float64Array,
  degree: number,
  qmin: number,
  qmaxInst: number,
): Float64Array | null {
  const row = (at: number) => legendre(degree, (2 * at) / qmaxInst - 1).map((p) => p * at);
  const used = [...q.keys()].filter(
    (i) => (q[i] as number) >= qmin && (q[i] as number) <= qmaxInst + 1e-9,
  );
  if (used.length < degree + 5) return null;
  const fit = linearModelFit(
    used.map((i) => row(q[i] as number)),
    used.map((i) => f[i] as number),
    used.map((i) => 1 / Math.sqrt(weight[i] as number)),
  );
  if (!fit) return null;
  return q.map((at) => row(at).reduce((sum, v, k) => sum + v * (fit.parameters[k] as number), 0));
}

/** Corrects, normalises and transforms a pattern, or says in plain words why it cannot. */
export function reducePattern(
  input: ReduceInput,
): { ok: true; result: Reduced } | { ok: false; error: string } {
  const { factors, composition } = input;
  const missing = Object.keys(composition).find((e) => !factors[e]);
  if (missing || Object.keys(composition).length === 0)
    return { ok: false, error: `No scattering factor is known here for ${missing ?? 'nothing'}.` };
  if (!(input.qmin > 0 && input.qmax > input.qmin + 1))
    return { ok: false, error: 'Qmax must lie at least 1 Å⁻¹ above Qmin, and Qmin above 0.' };
  if (input.qmaxInst < input.qmax)
    return { ok: false, error: 'The correction must reach at least to Qmax.' };
  if (input.qmaxInst > MAX_Q)
    return {
      ok: false,
      error: `The scattering factors used here end at Q = ${MAX_Q.toFixed(1)} Å⁻¹. Choose a smaller Qmax.`,
    };
  const kept = [...input.q.keys()].filter(
    (i) => (input.q[i] as number) > 0.05 && (input.q[i] as number) <= input.qmaxInst + 1e-9,
  );
  const n = kept.length;
  if (n < 50) return { ok: false, error: 'Fewer than 50 points lie below Qmax.' };
  const q = Float64Array.from(kept, (i) => input.q[i] as number);
  if ((q[0] as number) > input.qmin + 0.1 || (q[n - 1] as number) < input.qmax - 0.1)
    return {
      ok: false,
      error: `The data run from ${(q[0] as number).toFixed(2)} to ${(q[n - 1] as number).toFixed(2)} Å⁻¹, less than the chosen Q range.`,
    };
  const weight = q.map((v, i) => {
    const before = i > 0 ? v - (q[i - 1] as number) : 0;
    const after = i < n - 1 ? (q[i + 1] as number) - v : 0;
    return (before + after) / 2;
  });
  const raw = Float64Array.from(kept, (i) => input.intensity[i] as number);
  const variance = raw.map((v) => Math.max(v, 1));
  const container = input.container;
  if (container)
    for (let i = 0; i < n; i++) {
      const b = interpolate(container.q, container.intensity, q[i] as number);
      if (Number.isNaN(b)) {
        if ((q[i] as number) < input.qmin) continue;
        return { ok: false, error: 'The container pattern does not cover the chosen Q range.' };
      }
      raw[i] = (raw[i] as number) - input.containerScale * b;
      variance[i] = (variance[i] as number) + input.containerScale ** 2 * Math.max(b, 1);
    }
  const scale = q.map((v) => {
    const theta = Math.asin(Math.min(1, (v * input.wavelengthA) / (4 * Math.PI)));
    const p = input.tube ? (1 + Math.cos(2 * theta) ** 2) / 2 : 1;
    return p * (input.muR > 0 ? cylinderAbsorption(input.muR, theta) : 1);
  });
  const self = new Float64Array(n);
  const f1 = new Float64Array(n);
  let top = 0;
  let bottom = 0;
  for (let i = 0; i < n; i++) {
    const at = q[i] as number;
    const m = meanScattering(composition, factors, at);
    // Fewer photons are detected after the recoil, about (E'/E)².
    const recoil = (1 + (2 * COMPTON_A * input.wavelengthA * at * at) / (4 * Math.PI) ** 2) ** -2;
    self[i] = m.f2 + (input.compton ? m.compton * recoil : 0);
    f1[i] = m.f * m.f;
    if (at < input.qmin) continue;
    // Q²-weighted means of I/⟨f⟩² and of the self scattering agree, because ∫Q²(S − 1)dQ is
    // small (J. Krogh-Moe, Acta Cryst. 9 (1956) 951; N. Norman, Acta Cryst. 10 (1957) 370).
    const w = ((weight[i] as number) * at * at) / (m.f * m.f);
    top += w * (self[i] as number);
    bottom += (w * (raw[i] as number)) / (scale[i] as number);
  }
  const norm = top / bottom;
  if (!(norm > 0) || !Number.isFinite(norm))
    return {
      ok: false,
      error: 'Nothing is left after the container is taken off. Lower the container scale.',
    };
  const normalised = raw.map((v, i) => (norm * v) / (scale[i] as number));
  const fRaw = q.map(
    (v, i) => (v * ((normalised[i] as number) - (self[i] as number))) / (f1[i] as number),
  );
  const degree = (input.rpoly * input.qmaxInst) / Math.PI;
  const low = Math.floor(degree);
  const share = degree - low;
  const a = polynomial(q, fRaw, weight, low, input.qmin, input.qmaxInst);
  const b = share > 0 ? polynomial(q, fRaw, weight, low + 1, input.qmin, input.qmaxInst) : a;
  if (!a || !b) return { ok: false, error: 'The polynomial correction could not be fitted.' };
  const f = fRaw.map((v, i) => v - (1 - share) * (a[i] as number) - share * (b[i] as number));
  const sigma = input.counts
    ? q.map(
        (v, i) =>
          (v * norm * Math.sqrt(variance[i] as number)) /
          ((scale[i] as number) * (f1[i] as number)),
      )
    : null;
  return {
    ok: true,
    result: {
      q,
      normalised,
      self,
      s: f.map((v, i) => 1 + v / (q[i] as number)),
      fRaw,
      f,
      weight,
      ...transform(q, f, weight, input, sigma),
      degree,
    },
  };
}
