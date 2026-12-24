import {
  GAP_READING_NAMES,
  gapConsensus,
  type GapConsensus,
  type GapEstimate,
  type GapReading,
} from '../../core/uvvis/gapMethods';
import { TRANSITIONS, type UrbachFit } from '../../core/uvvis/tauc';
import type { Spectrum } from '../../core/uvvis/types';
import { formatWithSigma } from '../../ui/format';
import { cleanAll, spectrumJob } from './analysis';
import type { BandGapAnalysis, BandGapJob } from './bandGap';
import { bandGapFor, type BandGapChoice, type UvvisData } from './data';

/** What decides the band gaps. */
type GapData = Pick<UvvisData, 'spectra' | 'cleaning' | 'bandGap'>;

/** Analyses needed per spectrum to read its gap in every way. */
const PER_SPECTRUM = 4;

/**
 * The jobs behind the side-by-side table: the choice in use, then the three Tauc readings, with the
 * cross-checks, both derivatives and the Urbach tail switched on among them. Regions set by the
 * user are kept.
 */
export function gapMethodJobs(data: GapData): { spectra: Spectrum[]; jobs: BandGapJob[] } {
  const cleaned = cleanAll(data.spectra, data.cleaning);
  const spectra: Spectrum[] = [];
  const jobs: BandGapJob[] = [];
  data.spectra.forEach((spectrum, i) => {
    const choice = bandGapFor(data, spectrum.id);
    const variants: BandGapChoice[] = [
      { ...choice, urbach: { ...choice.urbach, enabled: true } },
      {
        ...choice,
        method: 'axis',
        derivative: 'linear',
        cody: { ...choice.cody, enabled: true },
        sigmoid: { ...choice.sigmoid, enabled: true },
      },
      { ...choice, method: 'subtract-baseline', derivative: 'log' },
      { ...choice, method: 'baseline-crossing' },
    ];
    const made = variants.map((v) => spectrumJob(data, cleaned, i, v));
    if (made.some((j) => j === null)) return;
    spectra.push(spectrum);
    jobs.push(...(made as BandGapJob[]));
  });
  return { spectra, jobs };
}

export interface GapComparison {
  spectrum: Spectrum;
  choice: BandGapChoice;
  /** The analysis in use, with its Urbach tail. */
  used: BandGapAnalysis;
  estimates: GapEstimate[];
  consensus: GapConsensus | null;
  /** Urbach energy of the tail, or null when the spectrum shows no clear exponential tail. */
  urbach: UrbachFit | null;
}

/** Smallest R² of the straight line in ln S for a tail to be called exponential (own choice). */
const TAIL_R2 = 0.95;

/**
 * The Urbach fit when it shows a real tail: ln S is a straight line (R² of at least 0.95) and S rises
 * by at least a factor e over the region. Otherwise the "energy" is only the slope of a background.
 */
export function clearTail(urbach: BandGapAnalysis['urbach']): UrbachFit | null {
  const fit = urbach?.fit;
  const region = urbach?.region;
  if (!fit || !region || fit.rSquared < TAIL_R2) return null;
  return Math.abs(region[1] - region[0]) >= fit.euEv ? fit : null;
}

function estimatesOf(
  choice: BandGapChoice,
  used: BandGapAnalysis,
  axis: BandGapAnalysis,
  subtract: BandGapAnalysis,
  crossing: BandGapAnalysis,
): GapEstimate[] {
  const line = (
    reading: GapReading,
    fit: { egEv: number; egSigma: number } | null | undefined,
    counted: boolean,
    why: string,
  ): GapEstimate => ({
    reading,
    egEv: fit?.egEv ?? null,
    sigma: fit && Number.isFinite(fit.egSigma) ? fit.egSigma : null,
    counted: counted && !!fit,
    why: fit ? why : 'No value could be read this way.',
  });
  const background = used.subGapLevel || used.method !== 'axis';
  const cody = choice.transition === 'indirect-allowed';
  const steepest = 'It marks the steepest point of the edge, which lies above the gap.';
  const peak = (reading: GapReading, d: BandGapAnalysis['derivative']): GapEstimate => ({
    reading,
    egEv: d && !d.atEdge ? d.egEv : null,
    sigma: null,
    counted: false,
    why: d && !d.atEdge ? steepest : 'No maximum was found near the edge.',
  });
  return [
    line(
      'axis',
      axis.fit,
      !background,
      background
        ? 'The spectrum absorbs below the edge, so this line meets the axis below the gap.'
        : '',
    ),
    line('subtract-baseline', subtract.signalBaseline ? subtract.fit : null, true, ''),
    line('baseline-crossing', crossing.taucBaseline ? crossing.fit : null, true, ''),
    line(
      'cody',
      axis.cody?.fit,
      cody && !background,
      cody
        ? background
          ? 'It takes the edge to fall to zero, but the spectrum absorbs below it.'
          : ''
        : 'It assumes an indirect or amorphous edge, not the transition chosen here.',
    ),
    line('sigmoid', axis.sigmoid?.fit, true, 'Empirical constants (Zanatta 2019).'),
    peak('derivative', axis.derivative),
    peak('log-derivative', subtract.derivative),
  ];
}

/** The comparison per spectrum, given the analyses of `gapMethodJobs` in the same order. */
export function gapComparisons(
  data: Pick<UvvisData, 'bandGap'>,
  spectra: readonly Spectrum[],
  analyses: readonly BandGapAnalysis[],
): GapComparison[] {
  return spectra.map((spectrum, i) => {
    const own = analyses.slice(i * PER_SPECTRUM, (i + 1) * PER_SPECTRUM);
    const [used, axis, subtract, crossing] = own as [
      BandGapAnalysis,
      BandGapAnalysis,
      BandGapAnalysis,
      BandGapAnalysis,
    ];
    const choice = bandGapFor(data, spectrum.id);
    const estimates = used.fit ? estimatesOf(choice, used, axis, subtract, crossing) : [];
    return {
      spectrum,
      choice,
      used,
      estimates,
      consensus: gapConsensus(used.fit, estimates),
      urbach: clearTail(used.urbach),
    };
  });
}

/** One row of the side-by-side CSV file. */
export const gapMethodRows = (comparisons: readonly GapComparison[]) =>
  comparisons.flatMap((c) =>
    c.estimates.map((e) => ({
      sample: c.spectrum.name,
      method: GAP_READING_NAMES[e.reading],
      ...e,
    })),
  );

/** The recommended band gap in one sentence. */
export function recommendedText(c: GapComparison): string {
  if (!c.consensus) return 'No band gap can be recommended for this spectrum.';
  const { egEv, uncertainty, lowest, highest, methods } = c.consensus;
  const transition = TRANSITIONS[c.choice.transition].label.toLowerCase();
  if (uncertainty === null)
    return `Recommended: Eg = ${egEv.toFixed(2)} eV (${transition}). No other method could be read, so the spread is not known.`;
  return `Recommended: Eg = ${formatWithSigma(egEv, Math.max(uncertainty, 0.005))} eV (${transition}). The ${methods} methods that count lie between ${lowest.toFixed(2)} and ${highest.toFixed(2)} eV.`;
}
