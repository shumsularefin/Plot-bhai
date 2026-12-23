import type { SaedCalibration } from './calibration';
import { electronWavelength } from './electron';

/**
 * Methods paragraph for an SAED ring analysis, written from the settings actually used. Every
 * number comes from the input; nothing is said that the analysis did not do.
 */
export interface SaedMethodsInput {
  software: string;
  synthetic: boolean;
  centre: { x: number; y: number; method: 'auto' | 'circle' | 'click' | 'typed'; points: number };
  statistic: 'mean' | 'median';
  binWidth: number;
  backgroundWidth: number;
  /** Window of the white top-hat applied before the profile (pixels), null when not applied. */
  haloWindow?: number | null;
  /** Whether burned-in annotations were left out of the profile. */
  annotationsMasked?: boolean;
  /** Whether a beam stop was found and left out of the profile. */
  beamStopMasked?: boolean;
  /** Elliptical distortion that was corrected, null or absent when none was. */
  distortion?: { ratio: number; ratioError: number; azimuth: number; azimuthError: number } | null;
  calibration: SaedCalibration;
  /** The pixel size is the one the microscope software stored in the image file. */
  calibrationFromFile?: boolean;
  /** Factor applied to every d to fit a phase, and that phase. */
  correction?: { factor: number; phase: string } | null;
  /** d-spacings of the rings, Å, from the centre outwards. */
  spacings: readonly number[];
  addedByHand: number;
  tolerancePercent: number;
  /** Phases compared, with the source, rings explained and refined cell, if any. */
  phases: readonly {
    name: string;
    formula: string;
    source: string;
    explained: number;
    total: number;
    fromStructure: boolean;
    cell: string | null;
  }[];
}

const num = (v: number, digits: number) => Number(v.toPrecision(digits)).toString();

/** What the calibration was, as a noun phrase: "a scale bar of 10 nm⁻¹ measured as 125 pixels …". */
export function calibrationText(cal: SaedCalibration, fromFile: boolean): string {
  switch (cal.kind) {
    case 'pixel':
      return `the reciprocal pixel size of ${num(cal.perPixel ?? 0, 4)} nm⁻¹ per pixel${fromFile ? ' stored in the image file' : ''}`;
    case 'scale-bar':
      return `a scale bar of ${num(cal.value ?? 0, 4)} nm⁻¹ measured as ${num(cal.lengthPx ?? 0, 4)} pixels on the pattern`;
    case 'camera': {
      const lambda = electronWavelength(cal.kV ?? 0);
      return `a camera length of ${num(cal.cameraLengthMm ?? 0, 4)} mm at ${num(cal.kV ?? 0, 4)} kV (relativistic electron wavelength ${lambda.toFixed(5)} Å) and a detector pixel size of ${num(cal.pixelUm ?? 0, 4)} µm, with tan 2θ = R/L and Bragg's law`;
    }
    case 'ring':
      return `a ring of known spacing d = ${num(cal.d ?? 0, 5)} Å${cal.label ? ` (${cal.label})` : ''} at a radius of ${num(cal.radiusPx ?? 0, 5)} pixels`;
    default:
      return 'no calibration';
  }
}

export function saedMethodsText(input: SaedMethodsInput): string {
  const parts: string[] = [];
  if (input.synthetic)
    parts.push(
      'Note: this analysis was made on a synthetic example pattern, not on a measurement.',
    );
  const c = input.centre;
  const centreHow =
    c.method === 'auto'
      ? 'found automatically as the point about which the pattern is most nearly centrosymmetric (self-convolution followed by a sub-pixel search minimising the difference between the pattern and its 180° rotation, with any beam stop left out)'
      : c.method === 'circle'
        ? `taken as the centre of a least-squares circle through ${c.points} points on one ring`
        : 'set by hand';
  parts.push(
    `Selected area electron diffraction (SAED) ring patterns were analysed with ${input.software}. The centre of the pattern was ${centreHow}, at (${c.x.toFixed(2)}, ${c.y.toFixed(2)}) pixels.`,
  );
  const prep: string[] = [];
  if (input.haloWindow)
    prep.push(
      `the diffuse background broader than ${num(input.haloWindow, 3)} pixels was removed with a white top-hat filter`,
    );
  if (input.annotationsMasked) prep.push('any burned-in scale bars and labels were left out');
  if (input.beamStopMasked) prep.push('the beam stop was left out');
  if (prep.length > 0) {
    const last = prep.pop() as string;
    const list = prep.length > 0 ? `${prep.join(', ')} and ${last}` : last;
    parts.push(`Before the profile was taken, ${list}.`);
  }
  if (input.distortion) {
    const { ratio, ratioError, azimuth, azimuthError } = input.distortion;
    parts.push(
      `The rings were elliptical (see D. R. G. Mitchell and J. A. Van den Berg, Ultramicroscopy 160 (2016) 140–145, for this distortion): the ratio of the long to the short axis was ${ratio.toFixed(4)} ± ${ratioError.toFixed(4)}, with the long axis at ${azimuth.toFixed(1)} ± ${azimuthError.toFixed(1)}° anticlockwise from the horizontal of the image, from a robust fit to the ring radii in 10° sectors. The pattern was made round with a linear map that keeps areas; radii below are those of the round rings.`,
    );
  }
  parts.push(
    `The intensity was averaged azimuthally (${input.statistic} of each ${num(input.binWidth, 3)}-pixel-wide annulus) into a radial profile, a SNIP background (half width ${num(input.backgroundWidth, 3)} pixels) was subtracted, and each ring was located as the centre of a Gaussian fitted to the upper half of its peak${input.addedByHand > 0 ? ` (${input.addedByHand} of the rings were marked by hand)` : ''}.`,
  );
  parts.push(
    `Radii were converted to d-spacings with ${calibrationText(input.calibration, input.calibrationFromFile ?? false)}.`,
  );
  if (input.correction)
    parts.push(
      `Every d-spacing was then multiplied by ${input.correction.factor.toFixed(3)}, the factor that best fits the lines of ${input.correction.phase}, so the calibration rests on that phase.`,
    );
  if (input.spacings.length > 0)
    parts.push(
      `${input.spacings.length} ring${input.spacings.length === 1 ? ' was' : 's were'} measured, at d = ${input.spacings.map((d) => d.toFixed(3)).join(', ')} Å.`,
    );
  if (input.phases.length > 0) {
    const anyStructure = input.phases.some((p) => p.fromStructure);
    parts.push(
      `The d-spacings were compared, within ${num(input.tolerancePercent, 3)} % in d, with the lines of ${input.phases
        .map((p) => `${p.name} (${p.formula}, ${p.source})`)
        .join(
          '; ',
        )}${anyStructure ? ', calculated from their structures with kinematic ring intensities and electron scattering factors from the Mott–Bethe formula' : ''}.`,
    );
    for (const p of input.phases)
      parts.push(
        `${p.name} accounts for ${p.explained} of the ${p.total} rings${p.cell ? `; the cell refined from them is ${p.cell}` : ''}.`,
      );
  }
  return parts.join(' ');
}
