import scattering from '../../../../data/reference/scattering-factors.json';
import type { PdfModel } from '../../../core/xrd/pdf/fit';
import { distancePeaks, type DistancePeak } from '../../../core/xrd/pdf/peaks';
import { MAX_Q, qFromTwoTheta, reducePattern, type Reduced } from '../../../core/xrd/pdf/reduce';
import { effectiveWavelengthA } from '../../../core/xrd/radiation';
import { xrayScattering, type FormFactors } from '../../../core/xrd/reference/powder';
import { cellKind } from '../../../core/xrd/rietveld/cell';
import { crystalFromStored } from '../../../core/xrd/structure/geometry';
import type { Pattern } from '../../../core/xrd/types';
import { parseFormula } from '../../../core/thermal/formula';
import type { PdfData, PdfStructure } from './data';

export const factors = (scattering as unknown as { factors: FormFactors }).factors;

/** Below this Qmax (Å⁻¹) the peaks of G(r) are too broad for real work; see `rangeNote`. */
export const GOOD_QMAX = 15;

export const wavelengthOf = (data: Pick<PdfData, 'radiation'>): number =>
  effectiveWavelengthA(data.radiation);

const toQ = (scan: Pattern, data: PdfData): Float64Array =>
  data.axis === 'q'
    ? scan.twoTheta
    : scan.twoTheta.map((t) => qFromTwoTheta(t, wavelengthOf(data)));

/** The Q range used: the typed one, or what the data hold. */
export function qRange(data: PdfData): { qmin: number; qmax: number } | null {
  if (!data.scan) return null;
  const q = toQ(data.scan, data);
  const low = q.find((v) => v > 0.05) ?? 0.05;
  const high = q[q.length - 1] as number;
  return {
    qmin: data.qmin ?? Math.max(0.6, Math.ceil(low * 10) / 10),
    qmax: data.qmax ?? Math.floor(Math.min(high, MAX_Q) * 10) / 10,
  };
}

export type Reduction = { ok: true; result: Reduced } | { ok: false; error: string };

/** S(Q), F(Q) and G(r) from the pattern, or the first thing that is missing. */
export function reductionOf(data: PdfData): Reduction | null {
  const range = qRange(data);
  if (data.source !== 'pattern' || !data.scan || !range) return null;
  if (data.composition.trim() === '')
    return { ok: false, error: 'Give the composition of the sample, for example CeO2.' };
  const formula = parseFormula(data.composition);
  if (!formula.ok) return { ok: false, error: formula.error };
  if (!(data.rpoly !== null && data.rpoly > 0 && data.rmax !== null && data.rmax >= 5))
    return { ok: false, error: 'Give rpoly above 0 and a largest r of at least 5 Å.' };
  return reducePattern({
    q: toQ(data.scan, data),
    intensity: data.scan.intensity,
    container: data.container
      ? { q: toQ(data.container, data), intensity: data.container.intensity }
      : null,
    containerScale: data.containerScale ?? 0,
    composition: formula.counts,
    factors,
    wavelengthA: wavelengthOf(data),
    tube: data.tube,
    muR: data.muR ?? 0,
    compton: data.compton,
    ...range,
    qmaxInst: range.qmax,
    rpoly: data.rpoly,
    lorch: data.lorch,
    rmax: Math.min(data.rmax, 100),
    dr: 0.02,
    counts: data.scan.intensityUnit === 'counts',
  });
}

export interface GofR {
  r: Float64Array;
  g: Float64Array;
  sigma: Float64Array | null;
  qmin: number;
  qmax: number;
  lorch: boolean;
  name: string;
  synthetic: boolean;
}

/** The G(r) to work with, from the pattern or a loaded file. */
export function grOf(data: PdfData, reduction: Reduction | null): GofR | null {
  if (data.source === 'gr') {
    if (!data.gr || !(data.grQmax !== null && data.grQmax > 2)) return null;
    const { r, g, name, synthetic } = data.gr;
    return { r, g, sigma: null, qmin: 0, qmax: data.grQmax, lorch: false, name, synthetic };
  }
  const range = qRange(data);
  if (!reduction?.ok || !range || !data.scan) return null;
  const { r, g, gSigma } = reduction.result;
  return {
    r,
    g,
    sigma: gSigma,
    ...range,
    lorch: data.lorch,
    name: data.scan.name,
    synthetic: data.scan.synthetic,
  };
}

/** What the Q range allows, in plain words. */
export function rangeNote(qmax: number): { text: string; poor: boolean } {
  const width = `Peaks closer together than about ${(Math.PI / qmax).toFixed(2)} Å cannot be told apart (π/Qmax).`;
  return qmax >= GOOD_QMAX
    ? { poor: false, text: width }
    : {
        poor: true,
        text: `Qmax is ${qmax.toFixed(1)} Å⁻¹, too small for real pair distribution work. Use the result only to see roughly where distances lie. Cu Kα reaches about 8 Å⁻¹ at most; Mo Kα reaches about 17, Ag Kα about 22, and a synchrotron 25 or more. ${width}`,
      };
}

/** Peaks of G(r) up to 10 Å. */
export const peaksOf = (gr: GofR, from: number): DistancePeak[] =>
  distancePeaks(gr.r, gr.g, from, gr.qmax, gr.lorch).filter((p) => p.r <= 10);

/** The model for the fit, or the first thing that is missing. */
export function pdfModel(
  data: PdfData,
  gr: GofR | null,
): { ok: true; model: Omit<PdfModel, 'factors'> } | { ok: false; error: string } {
  if (!gr) return { ok: false, error: 'There is no G(r) yet. Complete the earlier steps.' };
  const s = data.structure;
  if (!s) return { ok: false, error: 'Load the CIF file of a structure to compare with.' };
  const { fit } = data;
  if (fit.rmin === null || fit.rmax === null || fit.qdamp === null)
    return { ok: false, error: 'Give the range of the fit and Qdamp.' };
  if (fit.particle && !(fit.diameter !== null && fit.diameter > 5))
    return { ok: false, error: 'Give a starting particle diameter above 5 Å.' };
  return {
    ok: true,
    model: {
      crystal: crystalFromStored(s.cell, s.structure),
      kind: cellKind(s.crystalSystem, s.cell),
      scale: 1,
      qdamp: fit.qdamp,
      delta2: 0,
      diameter: fit.particle ? fit.diameter : null,
      u: null,
      refine: fit.refine,
      qmin: gr.qmin,
      qmax: gr.qmax,
      lorch: gr.lorch,
      rmin: fit.rmin,
      rmax: fit.rmax,
    },
  };
}

/**
 * Elements whose U the fit makes too large. The calculation weights each pair with scattering
 * factors at Q = 0, as PDFgui does, but the factor of a light atom falls faster with Q than that of
 * a heavy one, which looks like more motion. In the example U(O) comes out at 0.031 instead of
 * 0.009 Å² beside cerium, while the cell and the diameter are right.
 */
export function lightElements(crystal: PdfStructure): string[] {
  const electrons = new Map(
    crystal.structure.atoms.map(({ element }) => {
      const factor = factors[element];
      return [element, factor ? xrayScattering(factor, 0) : 0] as const;
    }),
  );
  const most = Math.max(...electrons.values());
  return [...electrons].filter(([, z]) => z < most / 2).map(([element]) => element);
}

/** Key of the data and settings a fit was made with, to tell when it is out of date. */
export const fitKey = (data: PdfData): string => {
  const { scan, container, gr, structure, fit } = data;
  return JSON.stringify(
    [
      { ...data, scan: scan?.id, container: container?.id, gr: gr?.name, plot: 0, structure: 0 },
      { ...fit, result: null },
      structure,
    ].map((v) => (v && 'fit' in v ? { ...v, fit: 0 } : v)),
  );
};

/** The stored fit when it still belongs to the settings. */
export const currentFit = (data: PdfData) =>
  data.fit.result && data.fit.result.key === fitKey(data) ? data.fit.result.fit : null;

/** Why step 1 is not complete, or null. */
export function uploadProblem(data: PdfData): string | null {
  if (data.source === 'gr')
    return !data.gr
      ? 'Load a G(r) file.'
      : data.grQmax === null
        ? 'Give the Qmax the G(r) was made with.'
        : null;
  if (!data.scan) return 'Load a total scattering pattern, or press Try with example data.';
  return data.composition.trim() === '' ? 'Give the composition of the sample.' : null;
}

export function reduceProblem(data: PdfData): string | null {
  const reduction = reductionOf(data);
  return reduction && !reduction.ok ? reduction.error : null;
}
