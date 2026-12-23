/*
 * Synthetic ring patterns with a known answer, for the example data and the tests.
 *
 * The image is
 *   I(r) = B / (1 + (r / r_b)²) + Σ_k A_k exp(−(r − R_k)² / (2 σ²)) + noise,
 * a smooth background that falls away from the direct beam plus one Gaussian ring per line, at
 * R_k = g_k / (g per pixel), with A_k the kinematic ring-averaged intensity (core/saed/electron.ts).
 * Noise is Gaussian with a fixed seed, so every run gives the same image. Grey levels are clipped
 * to 0…255, so the direct beam saturates as it does on a real detector. With a distortion, r is
 * the radius after the pattern is made round again (ellipse.ts), so every ring is an ellipse.
 */

import { ELEMENT_BY_SYMBOL } from '../elements';
import type { FormFactors } from '../xrd/reference/powder';
import { roundingMap, type Distortion } from './ellipse';
import { electronScattering, ringIntensities, type ElectronLine } from './electron';

export interface SyntheticRing {
  /** d-spacing, Å. */
  d: number;
  /** Peak height above the background, grey levels. */
  height: number;
}

export interface SyntheticPattern {
  width: number;
  height: number;
  /** Centre in continuous image coordinates (pixel i covers [i, i+1)). */
  cx: number;
  cy: number;
  /** Å⁻¹ per pixel. */
  gPerPixel: number;
  rings: readonly SyntheticRing[];
  /** Gaussian ring width σ, pixels. */
  sigma: number;
  /** Background height at the centre and its half-fall radius (pixels). */
  background: number;
  backgroundRadius: number;
  /** Standard deviation of the noise, grey levels. */
  noise: number;
  seed?: number;
  /** Elliptical distortion of the whole pattern; default none. */
  distortion?: Distortion;
}

/** Mulberry32: a small seeded generator, so the synthetic images are the same on every run. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The pattern as 8-bit grey levels, row by row. */
export function ringPattern(p: SyntheticPattern): Uint8Array {
  const out = new Uint8Array(p.width * p.height);
  const next = random(p.seed ?? 1);
  const gauss = () => {
    const u = Math.max(next(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
  };
  const radii = p.rings.map((ring) => 1 / ring.d / p.gPerPixel);
  const { xx, xy, yy } = roundingMap(p.distortion);
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const dx = x + 0.5 - p.cx;
      const dy = y + 0.5 - p.cy;
      const r = Math.hypot(xx * dx + xy * dy, xy * dx + yy * dy);
      let v = p.background / (1 + (r / p.backgroundRadius) ** 2);
      for (let k = 0; k < radii.length; k++) {
        const dr = r - (radii[k] as number);
        if (Math.abs(dr) < 6 * p.sigma)
          v +=
            (p.rings[k] as SyntheticRing).height * Math.exp((-dr * dr) / (2 * p.sigma * p.sigma));
      }
      if (p.noise > 0) v += p.noise * gauss();
      out[y * p.width + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return out;
}

/**
 * Lines of a face-centred cubic crystal of one element (one atom at 0,0,0 and the F centring):
 * reflections with h, k, l all even or all odd, |F| = 4 f_e, ring intensities m|F|²d².
 */
export function fccLines(
  a: number,
  element: string,
  factors: FormFactors,
  dMin: number,
): ElectronLine[] {
  if (!ELEMENT_BY_SYMBOL.has(element)) return [];
  const hMax = Math.floor(a / dMin);
  const byN = new Map<number, { m: number; hkl: Map<string, [number, number, number]> }>();
  for (let h = -hMax; h <= hMax; h++)
    for (let k = -hMax; k <= hMax; k++)
      for (let l = -hMax; l <= hMax; l++) {
        if (h === 0 && k === 0 && l === 0) continue;
        const parity = (Math.abs(h) % 2) + (Math.abs(k) % 2) + (Math.abs(l) % 2);
        if (parity !== 0 && parity !== 3) continue;
        const n = h * h + k * k + l * l;
        if (a / Math.sqrt(n) < dMin) continue;
        const entry = byN.get(n) ?? { m: 0, hkl: new Map() };
        entry.m++;
        const rep = [Math.abs(h), Math.abs(k), Math.abs(l)].sort((p, q) => q - p) as [
          number,
          number,
          number,
        ];
        entry.hkl.set(rep.join(','), rep);
        byN.set(n, entry);
      }
  const lines = [...byN.entries()]
    .sort((p, q) => p[0] - q[0])
    .map(([n, { m, hkl }]) => {
      const d = a / Math.sqrt(n);
      const f = 4 * electronScattering(element, 1 / (4 * d * d), factors);
      return { d, multiplicity: m, mf2: m * f * f, hkl: [...hkl.values()] };
    });
  return ringIntensities(lines);
}
