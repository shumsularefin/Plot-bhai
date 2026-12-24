/*
 * Kramers–Kronig transform of a specular reflectance spectrum at (near) normal incidence, from a
 * thick, polished, non-scattering sample. The Fresnel coefficient r = √R·e^(iθ) = (n + ik − 1)/(n + ik + 1),
 * and causality fixes the phase from R alone (F. Wooten, Optical Properties of Solids, Academic
 * Press, 1972, chapter 6):
 *   θ(ν) = (ν/π) ∫₀^∞ [ln R(ν′) − ln R(ν)] / (ν² − ν′²) dν′
 *   n = (1 − R) / (1 + R − 2√R cos θ),   k = 2√R sin θ / (1 + R − 2√R cos θ)
 * The subtraction of ln R(ν) removes the singularity, because P∫₀^∞ dν′/(ν² − ν′²) = 0. Inside the data the
 * integral is a trapezoid sum on the measured points; outside, R is held at its end value, for
 * which the integral has a closed form. That extrapolation is the main error: n near the ends of the
 * range, and everywhere if a strong band lies just outside it, is approximate.
 */

export interface KramersKronigResult {
  /** Refractive index and absorption (extinction) index, both dimensionless. */
  n: Float64Array;
  k: Float64Array;
}

/**
 * n and k from the reflectance as a fraction on increasing wavenumbers (cm⁻¹). Values are NaN where
 * R is not between 0 and 1; null when fewer than 10 points are usable.
 */
export function kramersKronig(
  wavenumber: Float64Array,
  reflectance: ArrayLike<number>,
): KramersKronigResult | null {
  const size = wavenumber.length;
  const n = new Float64Array(size).fill(NaN);
  const k = new Float64Array(size).fill(NaN);
  const keep: number[] = [];
  for (let i = 0; i < size; i++) {
    const r = reflectance[i] as number;
    if (r > 0 && r < 1 && (wavenumber[i] as number) > 0) keep.push(i);
  }
  const m = keep.length;
  if (m < 10) return null;
  const v = Float64Array.from(keep, (i) => wavenumber[i] as number);
  const lnR = Float64Array.from(keep, (i) => Math.log(reflectance[i] as number));
  // Trapezoid weights of the uneven grid.
  const w = v.map(
    (_, j) => ((v[Math.min(j + 1, m - 1)] as number) - (v[Math.max(j - 1, 0)] as number)) / 2,
  );
  const a = v[0] as number;
  const b = v[m - 1] as number;
  for (let i = 0; i < m; i++) {
    const vi = v[i] as number;
    const li = lnR[i] as number;
    let sum = 0;
    for (let j = 0; j < m; j++) {
      if (j === i) continue;
      const vj = v[j] as number;
      sum += ((w[j] as number) * ((lnR[j] as number) - li)) / ((vi - vj) * (vi + vj));
    }
    // At ν′ = ν the integrand tends to −(d ln R/dν)/(2ν).
    const p = Math.max(i - 1, 0);
    const q = Math.min(i + 1, m - 1);
    const slope = ((lnR[q] as number) - (lnR[p] as number)) / ((v[q] as number) - (v[p] as number));
    sum -= ((w[i] as number) * slope) / (2 * vi);
    // Constant R below the first and above the last point; the end points themselves add nothing.
    if (i > 0) sum += (((lnR[0] as number) - li) * Math.log((vi + a) / (vi - a))) / (2 * vi);
    if (i < m - 1)
      sum -= (((lnR[m - 1] as number) - li) * Math.log((b + vi) / (b - vi))) / (2 * vi);
    const theta = (vi / Math.PI) * sum;
    const root = Math.exp(li / 2);
    const R = root * root;
    const under = 1 + R - 2 * root * Math.cos(theta);
    n[keep[i] as number] = (1 - R) / under;
    k[keep[i] as number] = (2 * root * Math.sin(theta)) / under;
  }
  return { n, k };
}
