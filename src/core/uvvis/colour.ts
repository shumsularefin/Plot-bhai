/*
 * Colour of a sample from its transmittance or reflectance, for the CIE 1931 2° standard observer
 * and daylight illuminant D65 (CIE 015:2018; tables in data/uvvis/cie-1931-d65.json).
 *   X = k Σ S(λ) P(λ) x̄(λ),  Y and Z likewise with ȳ and z̄,  k = 100 / Σ S(λ) ȳ(λ)
 * over 380 to 780 nm in 5 nm steps, P the transmittance or reflectance as a fraction, S the
 * illuminant. Then x = X/(X+Y+Z), y = Y/(X+Y+Z) and CIE 1976 L*a*b* against the white of a perfect
 * (P = 1) sample. The screen colour uses the sRGB matrix and curve of IEC 61966-2-1.
 */

/** Colour matching functions and illuminant on a common grid (data/uvvis/cie-1931-d65.json). */
export interface ColourTables {
  fromNm: number;
  stepNm: number;
  x: readonly number[];
  y: readonly number[];
  z: readonly number[];
  d65: readonly number[];
}

/** The spectrum must cover this range; outside it the end value is held (it carries under 1 % of Y). */
export const COLOUR_RANGE_NM: readonly [number, number] = [400, 700];

export interface SampleColour {
  /** Tristimulus values, Y = 100 for a perfect sample. */
  XYZ: [number, number, number];
  /** Chromaticity coordinates. */
  x: number;
  y: number;
  /** CIE 1976 L*, a*, b* (D65 white). */
  Lab: [number, number, number];
  /** sRGB, 0 to 255, clipped to what a screen can show. */
  rgb: [number, number, number];
  /** False when the colour lies outside sRGB, so the swatch is only the nearest colour. */
  inGamut: boolean;
  /** True when the spectrum did not cover 380 to 780 nm and its end value was held. */
  extended: boolean;
}

/** Linear interpolation on increasing x, holding the end values outside the data. */
function hold(x: Float64Array, y: ArrayLike<number>, at: number): number {
  const n = x.length;
  if (at <= (x[0] as number)) return y[0] as number;
  if (at >= (x[n - 1] as number)) return y[n - 1] as number;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((x[mid] as number) <= at) lo = mid;
    else hi = mid;
  }
  const t = (at - (x[lo] as number)) / ((x[hi] as number) - (x[lo] as number));
  return (y[lo] as number) + t * ((y[hi] as number) - (y[lo] as number));
}

const cubeRoot = (t: number) =>
  t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29;

/**
 * Colour of a transmittance or reflectance spectrum (percent) on increasing wavelengths in nm.
 * Null when it does not cover 400 to 700 nm or holds a value that is not a number there.
 */
export function sampleColour(
  wavelengthNm: Float64Array,
  percent: ArrayLike<number>,
  tables: ColourTables,
): SampleColour | null {
  const n = wavelengthNm.length;
  const first = wavelengthNm[0] as number;
  const last = wavelengthNm[n - 1] as number;
  if (n < 2 || first > COLOUR_RANGE_NM[0] || last < COLOUR_RANGE_NM[1]) return null;
  const sum = [0, 0, 0];
  const white = [0, 0, 0];
  const cmf = [tables.x, tables.y, tables.z];
  for (let i = 0; i < tables.d65.length; i++) {
    const p = hold(wavelengthNm, percent, tables.fromNm + i * tables.stepNm) / 100;
    if (!Number.isFinite(p)) return null;
    for (let c = 0; c < 3; c++) {
      const w = (tables.d65[i] as number) * ((cmf[c] as readonly number[])[i] as number);
      white[c] = (white[c] as number) + w;
      sum[c] = (sum[c] as number) + w * p;
    }
  }
  const k = 100 / (white[1] as number);
  const XYZ = sum.map((v) => v * k) as [number, number, number];
  const total = XYZ[0] + XYZ[1] + XYZ[2];
  if (!(total > 0)) return null;
  const [fx, fy, fz] = XYZ.map((v, c) => cubeRoot(v / ((white[c] as number) * k))) as [
    number,
    number,
    number,
  ];
  const [X, Y, Z] = XYZ.map((v) => v / 100) as [number, number, number];
  const linear = [
    3.2406 * X - 1.5372 * Y - 0.4986 * Z,
    -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
    0.0557 * X - 0.204 * Y + 1.057 * Z,
  ];
  const rgb = linear.map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  }) as [number, number, number];
  return {
    XYZ,
    x: XYZ[0] / total,
    y: XYZ[1] / total,
    Lab: [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)],
    rgb,
    // Rounding in the matrix puts white itself a few parts in 10⁴ outside 0 to 1.
    inGamut: linear.every((v) => v >= -0.002 && v <= 1.002),
    extended:
      first > tables.fromNm || last < tables.fromNm + (tables.d65.length - 1) * tables.stepNm,
  };
}
