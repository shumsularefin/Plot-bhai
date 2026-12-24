import type { OpticalConstants } from './optics';

/*
 * Specular X-ray reflectivity of a stack of flat layers by the recursion of L. G. Parratt (Phys.
 * Rev. 95 (1954) 359), with interface roughness by the factor of L. Névot and P. Croce (Rev. Phys.
 * Appl. 15 (1980) 761). For the wavevector component normal to the surface in layer j,
 *   k_j = √(k0² sin²θ − 2 k0² (δ_j − iβ_j)),   k0 = 2π/λ,
 * the interface between layers j and j + 1 reflects
 *   r_j = (k_j − k_{j+1})/(k_j + k_{j+1}) · exp(−2 k_j k_{j+1} σ²),
 * and from the substrate upwards R_j = (r_j + R_{j+1} p)/(1 + r_j R_{j+1} p) with
 * p = exp(2 i k_{j+1} d_{j+1}). The reflectivity is |R_0|².
 *
 * The measured intensity is modelled as
 *   I = I0 · F(θ) · (R ⊗ resolution) + background,
 * with the footprint factor F = min(1, L sin θ / w) for a beam of width w on a sample of length L
 * (below that angle part of the beam misses the sample), and a Gaussian resolution in θ applied by
 * seven-point Gauss–Hermite quadrature. Lengths in Å.
 */

export interface Layer extends OpticalConstants {
  /** Å; ignored for the substrate. */
  thickness: number;
  /** Roughness σ of the upper surface of the layer, Å. */
  roughness: number;
}

export interface Instrument {
  /** Intensity of the direct beam and constant background, in the unit of the data. */
  scale: number;
  background: number;
  /** Beam width and sample length along the beam, mm; no footprint correction when either is 0. */
  beamWidth: number;
  sampleLength: number;
  /** Resolution, FWHM in θ, degrees; 0 for none. */
  resolution: number;
}

const RAD = Math.PI / 180;

/** Reflectivity |R|² at θ (degrees). `stack` runs from the top layer to the substrate (last). */
export function parratt(thetaDeg: number, wavelengthA: number, stack: readonly Layer[]): number {
  const k0 = (2 * Math.PI) / wavelengthA;
  const kz = k0 * Math.sin(Math.max(0, thetaDeg) * RAD);
  const kz2 = kz * kz;
  const two = 2 * k0 * k0;
  const n = stack.length;
  // Complex numbers as pairs (re, im); amplitude R starts at 0 below the substrate.
  let re = 0;
  let im = 0;
  let lowRe = 0;
  let lowIm = 0;
  let lowD = 0;
  let sigma = 0;
  for (let j = n; j >= 0; j--) {
    let kRe = kz;
    let kIm = 0;
    if (j > 0) {
      const layer = stack[j - 1] as Layer;
      // Square root with a positive imaginary part: the wave decays into the layer.
      const a = kz2 - two * layer.delta;
      const b = two * layer.beta;
      const m = Math.hypot(a, b);
      kRe = Math.sqrt(Math.max(0, (m + a) / 2));
      kIm = Math.sqrt(Math.max(0, (m - a) / 2));
    }
    if (j < n) {
      const dRe = kRe - lowRe;
      const dIm = kIm - lowIm;
      const sRe = kRe + lowRe;
      const sIm = kIm + lowIm;
      const s2 = sRe * sRe + sIm * sIm || 1e-300;
      let rRe = (dRe * sRe + dIm * sIm) / s2;
      let rIm = (dIm * sRe - dRe * sIm) / s2;
      if (sigma > 0) {
        const f = -2 * sigma * sigma;
        const g = Math.exp(f * (kRe * lowRe - kIm * lowIm));
        const phase = f * (kRe * lowIm + kIm * lowRe);
        const [c, s] = [g * Math.cos(phase), g * Math.sin(phase)];
        [rRe, rIm] = [rRe * c - rIm * s, rRe * s + rIm * c];
      }
      if (re !== 0 || im !== 0) {
        const g = Math.exp(-2 * lowIm * lowD);
        const phase = 2 * lowRe * lowD;
        const [c, s] = [g * Math.cos(phase), g * Math.sin(phase)];
        const pRe = re * c - im * s;
        const pIm = re * s + im * c;
        const nRe = rRe + pRe;
        const nIm = rIm + pIm;
        const qRe = 1 + rRe * pRe - rIm * pIm;
        const qIm = rRe * pIm + rIm * pRe;
        const q2 = qRe * qRe + qIm * qIm;
        re = (nRe * qRe + nIm * qIm) / q2;
        im = (nIm * qRe - nRe * qIm) / q2;
      } else {
        re = rRe;
        im = rIm;
      }
    }
    lowRe = kRe;
    lowIm = kIm;
    if (j > 0) {
      const layer = stack[j - 1] as Layer;
      lowD = layer.thickness;
      sigma = layer.roughness;
    }
  }
  return re * re + im * im;
}

/** Gauss–Hermite nodes and weights (weights divided by √π) for ∫ e^(−x²) f(x) dx. */
const NODES = [0, 0.816287882858965, 1.673551628767471, 2.651961356835233];
const WEIGHTS = [0.457142857142857, 0.240123178605013, 0.0307571239675865, 0.000548268855972218];

export const footprint = (thetaDeg: number, beamWidth: number, sampleLength: number): number =>
  beamWidth > 0 && sampleLength > 0
    ? Math.min(1, Math.max(0, (sampleLength * Math.sin(thetaDeg * RAD)) / beamWidth))
    : 1;

/** Modelled intensity at each θ (degrees). */
export function modelIntensity(
  theta: Float64Array,
  wavelengthA: number,
  stack: readonly Layer[],
  instrument: Instrument,
): Float64Array {
  const { scale, background, beamWidth, sampleLength, resolution } = instrument;
  // σ = FWHM/(2√(2 ln 2)), and the quadrature variable is (θ − θ0)/(√2 σ).
  const width = (resolution / (2 * Math.sqrt(2 * Math.LN2))) * Math.SQRT2;
  return theta.map((t) => {
    let r = 0;
    if (width > 0)
      for (let i = 0; i < NODES.length; i++) {
        const shift = width * (NODES[i] as number);
        const pair = parratt(t + shift, wavelengthA, stack);
        r +=
          (WEIGHTS[i] as number) * (i === 0 ? pair : pair + parratt(t - shift, wavelengthA, stack));
      }
    else r = parratt(t, wavelengthA, stack);
    return scale * footprint(t, beamWidth, sampleLength) * r + background;
  });
}
