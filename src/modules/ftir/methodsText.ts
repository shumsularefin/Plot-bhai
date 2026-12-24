import { SOFTWARE } from '../../ui/software';
import groups from '../../../data/ftir/groups.json';
import { sourcesText, type GroupTable } from '../../core/ftir/assign';
import { ftirMethodsParagraph, type FtirMethodsInput } from '../../core/ftir/methods';
import { DEFAULT_FTIR_PROCESSING } from '../../core/ftir/process';
import { bandArea } from '../../core/ftir/bands';
import { bandsFor, peaksFor, processingFor, type FtirData } from './data';
import { peakRows, pickedPeaksOf, processAll } from './analysis';
import { AMIDE_SOURCE, isAmideFit } from './AmideSection';
import { indexSentences } from './bandIndex';
import { shownQuantity } from './quantity';

/** The settings that went into the analysis, read from the saved session. */
export function methodsInput(data: FtirData): FtirMethodsInput {
  const rows = peakRows(data);
  const processed = processAll(data.spectra, data.processing);
  return {
    software: SOFTWARE,
    allSynthetic: data.spectra.length > 0 && data.spectra.every((s) => s.synthetic),
    digitized: data.spectra.filter((s) => s.source === 'digitized').length,
    spectra: data.spectra.map((s, i) => {
      const p = data.processing[s.id] ?? DEFAULT_FTIR_PROCESSING;
      const bands = bandsFor(data, s.id);
      const result = bands.fit.result;
      const fit =
        result && result.key === JSON.stringify(processingFor(data, s.id)) ? result.fit : null;
      const curve = processed[i];
      const own = rows.filter((r) => r.spectrum.id === s.id);
      return {
        kind: s.kind,
        reflectance: s.kind === 'reflectance' ? p.reflectance : null,
        co2: curve?.edited ?? null,
        atrReferenceCm: p.atr.enabled ? p.atr.referenceCm : null,
        baseline: p.baseline.enabled
          ? {
              method: p.baseline.method,
              degree: p.baseline.degree,
              logLambda: p.baseline.logLambda,
              p: p.baseline.p,
            }
          : null,
        smoothing: p.smoothing.enabled
          ? { window: p.smoothing.window, order: p.smoothing.order }
          : null,
        normalise:
          p.normalise.enabled && !curve?.messages.normalise?.some((m) => m.level === 'warning')
            ? { method: p.normalise.method, ...p.normalise.band }
            : null,
        prominencePercent: own.length > 0 ? peaksFor(data, s.id).prominencePercent : null,
        assignments: own.filter((r) => r.assignment !== '').length,
        handAdded: own.filter((r) => r.peak.origin === 'hand').length,
        shoulders: own.filter((r) => r.peak.origin === 'shoulder').length,
        removed: curve
          ? pickedPeaksOf(curve, peaksFor(data, s.id)).length -
            own.filter((r) => r.peak.origin === 'picked').length
          : 0,
        fit: fit
          ? {
              fromCm: fit.start,
              toCm: fit.end,
              profile: bands.fit.profile,
              bands: fit.peaks.length,
              rSquared: fit.rSquared,
              fromDerivative: bands.derivative.used
                ? { window: bands.derivative.window, order: bands.derivative.order }
                : null,
            }
          : null,
        areas: curve
          ? bands.areas.ranges.filter(
              (r) =>
                r.fromCm !== null &&
                r.toCm !== null &&
                bandArea(curve.wavenumber, curve.absorbance, r.fromCm, r.toCm) !== null,
            ).length
          : 0,
      };
    }),
    groupToleranceCm: data.spectra.length > 1 && rows.length > 0 ? data.compare.toleranceCm : null,
    differences: data.spectra.filter((s) => s.source === 'computed').length,
    toleranceCm: data.toleranceCm,
    rangeSource: sourcesText(groups as GroupTable),
    shown: shownQuantity(data, data.spectra).quantity,
  };
}

export const methodsText = (data: FtirData): string =>
  ftirMethodsParagraph({
    ...methodsInput(data),
    extras: [...indexSentences(data), ...amideSentences(data)],
  });

/** Fits of the amide I band that are read as secondary structure. */
export const amideFits = (data: FtirData) =>
  data.spectra.flatMap((s) => {
    const { amide, fit } = bandsFor(data, s.id);
    const { result } = fit;
    return amide &&
      result &&
      result.key === JSON.stringify(processingFor(data, s.id)) &&
      isAmideFit(result.fit)
      ? [{ spectrum: s, solvent: amide.solvent, fit: result.fit }]
      : [];
  });

function amideSentences(data: FtirData): string[] {
  const solvents = new Set(amideFits(data).map((f) => (f.solvent === 'h2o' ? 'H₂O' : 'D₂O')));
  return solvents.size > 0
    ? [
        `Secondary structure was estimated from the areas of the bands fitted to amide I (1700–1600 cm⁻¹), each assigned to the nearest mean frequency listed for ${[...solvents].join(' and ')} (${AMIDE_SOURCE}, Table 2).`,
      ]
    : [];
}
