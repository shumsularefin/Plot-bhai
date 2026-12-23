import { calibrationText } from './methods';
import type { SaedCalibration } from './calibration';

/**
 * Methods paragraph for a single-crystal spot pattern, written from the settings actually used.
 * Every number comes from the input; nothing is said that the analysis did not do.
 */
export interface SpotMethodsInput {
  software: string;
  synthetic: boolean;
  /** Fitted position of the direct beam, pixels. */
  centre: { x: number; y: number };
  window: number;
  spots: number;
  addedByHand: number;
  removedByHand: number;
  explained: number;
  /** Rms distance of the explained spots from the lattice, pixels. */
  rms: number;
  /** Null when the pattern was not calibrated. */
  calibration: SaedCalibration | null;
  calibrationFromFile?: boolean;
  correction?: { factor: number; phase: string } | null;
  scaleTolerancePercent: number;
  /** Phases compared, with their sources. */
  phases: readonly { name: string; formula: string; source: string }[];
  solution: {
    phase: string;
    /** "[011]". */
    axis: string;
    matched: number;
    byDoubleDiffraction: number;
    meanMisfit: number;
    /** Measured over calculated g, with a calibration. */
    scale: number;
    /** 1/nm per pixel implied, without a calibration. */
    impliedPerPixel: number | null;
    /** The solutions that fit about as well, as "phase [uvw]". */
    equals: readonly string[];
    /** The solutions named in equals fit clearly better; the user chose another. */
    chosenAgainst?: boolean;
    otherLabels: number;
  } | null;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function spotMethodsText(input: SpotMethodsInput): string {
  const parts: string[] = [];
  if (input.synthetic)
    parts.push(
      'Note: this analysis was made on a synthetic example pattern, not on a measurement.',
    );
  const byHand = [
    input.addedByHand > 0 ? `${count(input.addedByHand, 'spot')} added` : '',
    input.removedByHand > 0 ? `${count(input.removedByHand, 'spot')} removed` : '',
  ].filter(Boolean);
  parts.push(
    `The single-crystal selected area electron diffraction (SAED) pattern was indexed with ${input.software}. The background broader than ${Math.round(input.window)} pixels was removed with a white top-hat filter, and ${count(input.spots, 'spot')} above the local noise were located by their intensity-weighted centroids${byHand.length > 0 ? ` (${byHand.join(' and ')} by hand)` : ''}.`,
    `A two-dimensional lattice with a free origin was fitted to them by least squares; it explains ${input.explained} of the ${input.spots} spots with a root-mean-square distance of ${input.rms.toFixed(2)} pixels and puts the direct beam at (${input.centre.x.toFixed(2)}, ${input.centre.y.toFixed(2)}) pixels.`,
    input.calibration
      ? `Distances were converted to reciprocal spacings with ${calibrationText(input.calibration, input.calibrationFromFile ?? false).replace(/^a ring of/, 'a spot of')}; an error of the scale of up to ${input.scaleTolerancePercent} % was allowed for.`
      : 'The pattern was not calibrated, so only the ratios of distances and the angles were used.',
  );
  if (input.correction)
    parts.push(
      `The scale was then corrected so that every d-spacing is multiplied by ${input.correction.factor.toFixed(3)}, the factor that fits ${input.correction.phase}, so the calibration rests on that phase.`,
    );
  if (input.phases.length > 0)
    parts.push(
      `The lattice was compared with every pair of reflections of ${input.phases
        .map((p) => `${p.name} (${p.formula}, ${p.source})`)
        .join(
          '; ',
        )}, using the reciprocal metric of the cell, and the solutions were ranked by the misfit of the lattice, the strong reflections predicted but not observed, and the number of zones that could fit by accident.`,
    );
  const s = input.solution;
  if (s) {
    parts.push(
      `The pattern was indexed as ${s.phase} along the zone axis ${s.axis}: ${s.matched} of the ${input.spots} spots match, with a mean misfit of ${s.meanMisfit.toFixed(2)} % of the distance from the direct beam${s.impliedPerPixel === null ? ` and measured reciprocal spacings ${s.scale.toFixed(3)} times those calculated` : `, which implies a scale of ${s.impliedPerPixel.toPrecision(4)} nm⁻¹ per pixel`}.`,
    );
    if (s.byDoubleDiffraction > 0)
      parts.push(
        `${count(s.byDoubleDiffraction, 'matched spot')} ${s.byDoubleDiffraction === 1 ? 'is' : 'are'} kinematically forbidden and attributed to double diffraction.`,
      );
    if (s.equals.length > 0)
      parts.push(
        s.chosenAgainst
          ? `This solution was chosen by hand; the following fit better: ${s.equals.join('; ')}.`
          : `The following fit about equally well and are not excluded by the pattern: ${s.equals.join('; ')}.`,
      );
    if (s.otherLabels > 0)
      parts.push(
        'The indices of the spots can also be assigned in another way that symmetry does not make equivalent and that fits about as well.',
      );
    parts.push(
      'The indices are determined up to a rotation by 180° about the zone axis (h k l and −h −k −l cannot be told apart).',
    );
  }
  return parts.join(' ');
}
