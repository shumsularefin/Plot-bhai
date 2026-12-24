import {
  bandRatio,
  conversion,
  INDEX_PRESETS,
  measureBand,
  type BandRatio,
  type IndexPreset,
} from '../../core/ftir/bandIndex';
import { measureText } from './peakText';
import { noiseOf, processAll } from './analysis';
import { processingFor, type BandIndexSettings, type FtirData } from './data';

/*
 * The ratio of two bands for every spectrum (carbonyl index, degree of conversion, crystallinity
 * index), as shown, exported and described in Results.
 */

export const presetOf = (s: BandIndexSettings): IndexPreset | null =>
  INDEX_PRESETS.find((p) => p.id === s.preset) ?? null;

/** Settings of a published index, or of the user's own two bands ('own'). */
export function indexSettings(preset: string): BandIndexSettings | undefined {
  if (preset === '') return undefined;
  const p = INDEX_PRESETS.find((q) => q.id === preset);
  return {
    preset: p ? p.id : 'own',
    band: p ? [...p.band] : [null, null],
    reference: p ? [...p.reference] : [null, null],
    measure: p?.measure ?? 'area',
    baseline: p?.baseline ?? 'ends',
    conversion: p?.conversion ?? false,
    unreactedId: null,
  };
}

export interface IndexRow {
  id: string;
  name: string;
  /** Null when there is none; `problem` says why. */
  ratio: BandRatio | null;
  conversion: { percent: number; sigma: number } | null;
  problem: string | null;
}

export interface IndexResult {
  settings: BandIndexSettings;
  rows: IndexRow[];
  /** Names of spectra whose bands are measured from zero without a baseline correction. */
  noBaseline: string[];
}

type IndexInput = Pick<FtirData, 'spectra' | 'processing' | 'index'>;

/** The index of every spectrum, or null until both bands have a range. */
export function bandIndexResult(data: IndexInput): IndexResult | null {
  const s = data.index;
  if (!s) return null;
  const [b0, b1] = s.band;
  const [r0, r1] = s.reference;
  if (b0 === null || b1 === null || r0 === null || r1 === null) return null;
  const processed = processAll(data.spectra, data.processing);
  const rows = data.spectra.map((spectrum, i): IndexRow => {
    const row = { id: spectrum.id, name: spectrum.name, ratio: null, conversion: null };
    const curve = processed[i];
    if (!curve) return { ...row, problem: 'no data' };
    const noise = noiseOf(spectrum, processingFor(data, spectrum.id));
    const measure = (from: number, to: number) =>
      measureBand(curve.wavenumber, curve.absorbance, noise, from, to, s.measure, s.baseline);
    const band = measure(b0, b1);
    const reference = measure(r0, r1);
    if (!band || !reference) return { ...row, problem: 'outside the data' };
    const ratio = bandRatio(band, reference);
    return ratio
      ? { ...row, ratio, problem: null }
      : { ...row, problem: 'reference band not found' };
  });
  if (s.conversion) {
    const unreacted = rows.find((r) => r.id === s.unreactedId)?.ratio;
    if (unreacted)
      for (const r of rows)
        if (r.ratio && r.id !== s.unreactedId) r.conversion = conversion(r.ratio, unreacted);
  }
  return {
    settings: s,
    rows,
    noBaseline:
      s.baseline === 'zero'
        ? data.spectra.filter((q) => !processingFor(data, q.id).baseline.enabled).map((q) => q.name)
        : [],
  };
}

const span = ([a, b]: BandIndexSettings['band']) =>
  `${Math.max(a ?? 0, b ?? 0)}–${Math.min(a ?? 0, b ?? 0)} cm⁻¹`;

/** How the index is measured, in one phrase. */
export const indexText = (s: BandIndexSettings): string =>
  `${s.measure} of the band at ${span(s.band)} divided by the ${s.measure} of the band at ${span(s.reference)}, ${s.baseline === 'zero' ? 'above zero of the processed spectrum' : 'each above the straight line between its two ends'}`;

/** Sentences about the index for the methods text. */
export function indexSentences(data: IndexInput): string[] {
  const s = data.index;
  const result = bandIndexResult(data);
  if (!s || !result?.rows.some((r) => r.ratio)) return [];
  const preset = presetOf(s);
  const unreacted = data.spectra.find((q) => q.id === s.unreactedId);
  return [
    `The samples were compared by ${preset ? `an index (${preset.name}), the` : 'the'} ${indexText(s)}${preset ? ` (${preset.source})` : ''}; its uncertainty is that of the spectral noise only.`,
    ...(s.conversion && unreacted
      ? [
          `The degree of conversion is 100·(1 − r/r₀), r₀ the ratio of the unreacted sample ${unreacted.name}.`,
        ]
      : []),
  ];
}

/** Record lines about the index. */
export function indexLines(data: IndexInput): string[] {
  const result = bandIndexResult(data);
  if (!result) return [];
  const variable = (data as Partial<FtirData>).variable;
  return [
    `Ratio: ${indexText(result.settings)}`,
    ...result.rows.map((r) => {
      const x = variable?.values[r.id];
      const at = typeof x === 'number' ? ` (${variable?.name.trim() || 'variable'} = ${x})` : '';
      return `${r.name}${at}: ${r.ratio ? measureText(r.ratio.value, r.ratio.sigma) : r.problem}${r.ratio && !r.ratio.detected ? ' (band not above 3 times the noise)' : ''}${r.conversion ? `, conversion ${measureText(r.conversion.percent, r.conversion.sigma)} %` : ''}`;
    }),
  ];
}
