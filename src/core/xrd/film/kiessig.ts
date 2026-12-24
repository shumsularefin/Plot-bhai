import { linearModelFit } from '../../math/linearModel';

/*
 * First estimates from a reflectivity curve, before any model:
 * - the critical angle θ_c, where the intensity has fallen to half of the plateau of total
 *   reflection, δ = θ_c²/2 (radians);
 * - layer thicknesses from the Kiessig fringes. With the refraction-corrected wavevector change
 *   q′ = (4π/λ) √(sin²θ − sin²θ_c), a layer of thickness t gives fringes of period 2π/t in q′, so
 *   the size of the Fourier transform of the fringes against t peaks at the thicknesses (and at
 *   sums of thicknesses in a stack). The fringes are taken as log10(I q⁴) less a smooth cubic, with
 *   a Hann window.
 */

export interface ThicknessPeak {
  /** Å. */
  thickness: number;
  /** Half width of the peak at half height, Å: how finely the data resolve a thickness. */
  halfWidth: number;
  /** Height over the median of the transform. */
  strength: number;
}

export interface FringeAnalysis {
  /** Thickness axis, Å, and the size of the transform. */
  t: Float64Array;
  amplitude: Float64Array;
  peaks: ThicknessPeak[];
}

const RAD = Math.PI / 180;

/** Index of the end of the plateau: the highest point above θ = 0.05° (a direct beam may lie below). */
export function plateauIndex(theta: Float64Array, intensity: Float64Array): number {
  let best = -1;
  for (let i = 0; i < theta.length; i++)
    if (
      (theta[i] as number) > 0.05 &&
      (best < 0 || (intensity[i] as number) > (intensity[best] as number))
    )
      best = i;
  return Math.max(0, best);
}

/** Critical angle (degrees, θ) at half of the plateau, or null when the curve never falls to half. */
export function criticalAngle(theta: Float64Array, intensity: Float64Array): number | null {
  const top = plateauIndex(theta, intensity);
  const half = (intensity[top] as number) / 2;
  for (let i = top + 1; i < theta.length; i++) {
    const [y0, y1] = [intensity[i - 1] as number, intensity[i] as number];
    if (y1 <= half) {
      const [x0, x1] = [theta[i - 1] as number, theta[i] as number];
      // A plateau that starts with the data hides the edge.
      return top === 0 && i < 3 ? null : x0 + ((y0 - half) / (y0 - y1)) * (x1 - x0);
    }
  }
  return null;
}

/** Fourier transform of the fringes between two angles (θ, degrees); null when there is too little data. */
export function fringeAnalysis(
  theta: Float64Array,
  intensity: Float64Array,
  wavelengthA: number,
  criticalDeg: number,
  toDeg = Infinity,
): FringeAnalysis | null {
  const c = Math.sin(criticalDeg * RAD) ** 2;
  const k = (4 * Math.PI) / wavelengthA;
  const q: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < theta.length; i++) {
    const t = theta[i] as number;
    const v = intensity[i] as number;
    if (t < 1.15 * criticalDeg || t > toDeg || !(v > 0)) continue;
    const s2 = Math.sin(t * RAD) ** 2;
    q.push(k * Math.sqrt(s2 - c));
    y.push(Math.log10(v * s2 * s2));
  }
  if (q.length < 40) return null;
  const [q0, q1] = [q[0] as number, q[q.length - 1] as number];
  const u = q.map((v) => (2 * (v - q0)) / (q1 - q0) - 1);
  const smooth = linearModelFit(
    u.map((v) => [1, v, v * v, v * v * v]),
    y,
    u.map(() => 1),
  );
  if (!smooth) return null;
  // Uneven steps in q′ (even steps in θ) are weighted by their width.
  const w = q.map((_, i) => {
    const a = q[Math.max(0, i - 1)] as number;
    const b = q[Math.min(q.length - 1, i + 1)] as number;
    return ((b - a) / 2) * Math.cos((Math.PI / 2) * (u[i] as number)) ** 2;
  });
  const span = q1 - q0;
  const tMin = (2 * Math.PI * 1.5) / span;
  const step = Math.max(...q.slice(1).map((v, i) => v - (q[i] as number)));
  const tMax = Math.min((0.8 * Math.PI) / step, 5000);
  if (tMax < 3 * tMin) return null;
  const count = Math.min(3000, Math.ceil((8 * (tMax - tMin) * span) / (2 * Math.PI)));
  const t = Float64Array.from(
    { length: count },
    (_, i) => tMin + ((tMax - tMin) * i) / (count - 1),
  );
  const amplitude = t.map((thickness) => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < q.length; i++) {
      const v = (w[i] as number) * (smooth.residuals[i] as number);
      re += v * Math.cos((q[i] as number) * thickness);
      im += v * Math.sin((q[i] as number) * thickness);
    }
    return Math.hypot(re, im) / span;
  });
  const sorted = Float64Array.from(amplitude).sort();
  const median = sorted[sorted.length >> 1] as number;
  const top = sorted[sorted.length - 1] as number;
  const peaks: ThicknessPeak[] = [];
  for (let i = 1; i + 1 < count; i++) {
    const [a, b, d] = [amplitude[i - 1], amplitude[i], amplitude[i + 1]] as [
      number,
      number,
      number,
    ];
    if (!(b > a && b >= d) || b < 6 * median || b < 0.15 * top) continue;
    const shift = (a - d) / (2 * (a - 2 * b + d));
    const dt = (t[1] as number) - (t[0] as number);
    let half = i;
    while (half + 1 < count && (amplitude[half] as number) > b / 2) half++;
    peaks.push({
      thickness: (t[i] as number) + shift * dt,
      halfWidth: (half - i) * dt,
      strength: b / median,
    });
  }
  peaks.sort((p1, p2) => p2.strength - p1.strength);
  return { t, amplitude, peaks: peaks.slice(0, 5) };
}
