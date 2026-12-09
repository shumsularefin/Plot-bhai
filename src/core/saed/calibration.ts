/*
 * From a distance on the diffraction pattern to a spacing in the crystal.
 *
 * A ring of radius R on the detector belongs to diffracted beams at the angle 2θ from the direct
 * beam. With the camera length L (the effective distance from the sample to the detector),
 *   tan 2θ = R / L,
 * and Bragg's law gives the reciprocal spacing
 *   g = 1/d = 2 sin θ / λ.
 * Electron Bragg angles are small (2θ ≈ 0.02 rad for d = 1.2 Å at 200 kV), so R ≈ λ L g: the
 * familiar camera equation R d = λ L (D. B. Williams and C. B. Carter, Transmission Electron
 * Microscopy, 2nd ed., Springer 2009). The exact form is used here: g λ = R/L (1 − 3(R/L)²/8 + …),
 * so the two differ by 0.1 % at 2θ = 0.05 rad.
 *
 * Every other calibration gives g per pixel directly:
 *  - a scale bar in reciprocal units printed on the pattern (for example "5 1/nm"),
 *  - the reciprocal pixel size that the microscope software stores (1/nm per pixel),
 *  - a ring of known spacing d₀ measured at radius r₀ (pixels): g per pixel = 1 / (d₀ r₀).
 * In these the pattern is taken as flat in g, which is what the software that writes the scale
 * assumes too.
 *
 * Units: radii in pixels of the original image, g in Å⁻¹, d in Å. 1 nm⁻¹ = 0.1 Å⁻¹.
 */

import { electronWavelength } from './electron';

export type SaedCalibration =
  | { kind: 'none' }
  /** A scale bar drawn on the pattern: its length in pixels and the value printed next to it (1/nm). */
  | { kind: 'scale-bar'; lengthPx: number | null; value: number | null }
  /** The reciprocal pixel size, 1/nm per pixel. */
  | { kind: 'pixel'; perPixel: number | null }
  /** Camera length (mm), accelerating voltage (kV) and the detector's pixel size (µm), binning included. */
  | { kind: 'camera'; cameraLengthMm: number | null; kV: number | null; pixelUm: number | null }
  /** A ring of known d-spacing (Å) at the given radius (pixels), for example from a gold standard. */
  | { kind: 'ring'; radiusPx: number | null; d: number | null; label: string };

const positive = (v: number | null | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Converts radii (pixels) to g (Å⁻¹) and back. */
export interface RadiusScale {
  toG: (radiusPx: number) => number;
  toRadius: (g: number) => number;
  /** g per pixel near the centre (Å⁻¹), for widths and the methods text. */
  gPerPixel: number;
  /** The wavelength (Å), when the calibration gives it. */
  wavelength: number | null;
}

function linear(gPerPixel: number, wavelength: number | null = null): RadiusScale {
  return {
    toG: (r) => r * gPerPixel,
    toRadius: (g) => g / gPerPixel,
    gPerPixel,
    wavelength,
  };
}

/** The radius-to-g map of a calibration, or null while it is incomplete. */
export function radiusScale(cal: SaedCalibration): RadiusScale | null {
  switch (cal.kind) {
    case 'scale-bar':
      return positive(cal.lengthPx) && positive(cal.value)
        ? linear(cal.value / 10 / cal.lengthPx)
        : null;
    case 'pixel':
      return positive(cal.perPixel) ? linear(cal.perPixel / 10) : null;
    case 'ring':
      return positive(cal.radiusPx) && positive(cal.d) ? linear(1 / (cal.d * cal.radiusPx)) : null;
    case 'camera': {
      if (!positive(cal.cameraLengthMm) || !positive(cal.kV) || !positive(cal.pixelUm)) return null;
      const lambda = electronWavelength(cal.kV);
      const lengthMm = cal.cameraLengthMm;
      const mmPerPixel = cal.pixelUm / 1000;
      return {
        toG: (r) => (2 * Math.sin(Math.atan((r * mmPerPixel) / lengthMm) / 2)) / lambda,
        toRadius: (g) => (lengthMm * Math.tan(2 * Math.asin((g * lambda) / 2))) / mmPerPixel,
        gPerPixel: mmPerPixel / (lambda * lengthMm),
        wavelength: lambda,
      };
    }
    default:
      return null;
  }
}

/** Camera constant λL (Å·mm) of a camera-length calibration, as often quoted with the pattern. */
export function cameraConstant(cal: SaedCalibration): number | null {
  if (cal.kind !== 'camera' || !positive(cal.kV) || !positive(cal.cameraLengthMm)) return null;
  return electronWavelength(cal.kV) * cal.cameraLengthMm;
}
