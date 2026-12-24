import type { AmideSolvent } from '../../core/ftir/amide';
import type { BandBaseline, BandMeasure } from '../../core/ftir/bandIndex';
import type { SampleVariable } from '../shared/SampleTrend';
import { DEFAULT_TOLERANCE_CM } from '../../core/ftir/assign';
import { DEFAULT_GROUP_TOLERANCE_CM } from '../../core/ftir/compare';
import type { RegionFit } from '../../core/xrd/peaks/fit';
import type { ProfileKind } from '../../core/xrd/peaks/profiles';
import { DEFAULT_FTIR_PROCESSING, type FtirProcessing } from '../../core/ftir/process';
import { EXAMPLE_BANDS, generateFtir, transmittanceOf } from '../../core/ftir/synthetic';
import type { FtirSpectrum } from '../../core/ftir/types';
import { DEFAULT_EXPORT_SETTINGS } from '../../ui/plot/export';
import type { PlotSettings } from '../../ui/plot/PlotPanel';
import type { WizardState } from '../../ui/wizard/types';

/** What the plots in step 2 and the figure in step 5 show. */
export interface FtirView {
  quantity: 'absorbance' | 'transmittance';
}

/** Peak picking settings of one spectrum. */
export interface PeakSettings {
  /** Smallest prominence to keep, percent of the highest minus the lowest absorbance. */
  prominencePercent: number;
  /** Search range in cm⁻¹; null means the end of the spectrum. */
  fromCm: number | null;
  toCm: number | null;
}

export const DEFAULT_PEAK_SETTINGS: PeakSettings = {
  prominencePercent: 5,
  fromCm: null,
  toCm: null,
};

/**
 * An assignment the user accepted or typed for a peak. A picked peak has no identity of its own
 * (peaks are picked again whenever the processing changes), so the assignment keeps the position
 * of its peak at the moment it was made and is re-attached to the nearest peak after every
 * reprocessing (`attachAssignments` in analysis.ts). `id` identifies the assignment itself, so
 * that it can be edited or removed while it is not attached to a peak; a peak added by hand
 * (sub-stage 19c) can be referred to by an optional id added to this shape without a migration.
 */
export interface Assignment {
  id: string;
  /** Position of the peak when the assignment was made, cm⁻¹. */
  wavenumber: number;
  label: string;
}

/** A peak added by hand in the Pick peaks step, or a second-derivative shoulder the user accepted. */
export interface HandPeak {
  id: string;
  /** Position, cm⁻¹: the nearest local maximum to the click, or the click itself on a flank. */
  wavenumber: number;
  /** True for a shoulder (a second-derivative minimum with no maximum of its own). */
  shoulder: boolean;
}

/**
 * Hand edits of the picked peaks of one spectrum. Like assignments, they are kept by position, so
 * they survive reprocessing: a removed position hides the picked peak re-attached to it (the
 * pairing of `attachAssignments`), and a hand peak is measured again on the current spectrum.
 */
export interface PeakEdits {
  added: HandPeak[];
  /** Positions of picked peaks the user removed, cm⁻¹. */
  removed: number[];
}

export const NO_PEAK_EDITS: PeakEdits = { added: [], removed: [] };

/** The comparison table and the labels of the combined figure in Results. */
export interface CompareSettings {
  /** Peaks of different samples within this distance form one band, cm⁻¹. */
  toleranceCm: number;
  /** Sample the shifts are measured from; null means the first sample. */
  referenceId: string | null;
  /** Show the relative intensity of each peak in the comparison table. */
  relative: boolean;
  /** What labels the peaks in the combined figure. */
  labels: 'none' | 'wavenumber' | 'assignment' | 'both';
  /** Shade the spectral regions in the combined figure. */
  regions: boolean;
}

export const DEFAULT_COMPARE_SETTINGS: CompareSettings = {
  toleranceCm: DEFAULT_GROUP_TOLERANCE_CM,
  referenceId: null,
  relative: false,
  labels: 'wavenumber',
  regions: false,
};

/** A wavenumber range for an integrated band area, cm⁻¹. */
export interface AreaRange {
  fromCm: number | null;
  toCm: number | null;
  label: string;
}

/** Second derivative, band fitting, band areas and subtraction of one spectrum (step 4). */
/** The ratio of two bands, measured the same way in every spectrum. */
export interface BandIndexSettings {
  /** Id of the published index, or 'own'. */
  preset: string;
  /** Ranges in cm⁻¹. */
  band: [number | null, number | null];
  reference: [number | null, number | null];
  measure: BandMeasure;
  baseline: BandBaseline;
  /** Also give the degree of conversion against the unreacted spectrum. */
  conversion: boolean;
  unreactedId: string | null;
}

export interface BandSettings {
  /** Protein secondary structure from the fit; missing until used. */
  amide?: { solvent: AmideSolvent };
  derivative: {
    /** Savitzky–Golay window (odd number of points) and polynomial order. */
    window: number;
    order: number;
    /** Smallest minimum kept, percent of the deepest one. */
    depthPercent: number;
    /** True when the fit's starting positions were taken from the minima. */
    used: boolean;
  };
  fit: {
    fromCm: number | null;
    toCm: number | null;
    profile: ProfileKind;
    /** Starting band positions, cm⁻¹. */
    centres: number[];
    /**
     * The last fit, cleared when its settings change; `key` records the processing it was made
     * on, so a fit made before the spectrum was processed differently is shown as out of date.
     */
    result: { key: string; fit: RegionFit } | null;
  };
  areas: {
    ranges: AreaRange[];
    /** Index of the range the others are divided by. */
    reference: number;
  };
  subtract: {
    referenceId: string | null;
    /** Scale factor k in A_sample − k · A_reference. */
    factor: number;
    /** Range where only the reference absorbs, for finding k. */
    fromCm: number | null;
    toCm: number | null;
  };
}

/**
 * Defaults of my own choosing, adjustable on screen. A 15-point window with a cubic smooths
 * noise in the second derivative while keeping bands a few tens of points wide.
 */
export const DEFAULT_BAND_SETTINGS: BandSettings = {
  derivative: { window: 15, order: 3, depthPercent: 5, used: false },
  fit: { fromCm: null, toCm: null, profile: 'pseudo-voigt', centres: [], result: null },
  areas: { ranges: [], reference: 0 },
  subtract: { referenceId: null, factor: 1, fromCm: null, toCm: null },
};

/** Everything saved for an FTIR analysis. */
export interface FtirData {
  spectra: FtirSpectrum[];
  plot: PlotSettings;
  view: FtirView;
  /** Processing settings per spectrum id. Missing means every step is off. */
  processing: Record<string, FtirProcessing>;
  /** Peak picking per spectrum id. */
  peaks: Record<string, PeakSettings>;
  /** Accepted or edited assignments per spectrum id. */
  assignments: Record<string, Assignment[]>;
  /** Peaks added or removed by hand, per spectrum id. Missing means none. */
  peakEdits: Record<string, PeakEdits>;
  /** Comparison across samples and figure labels in Results. */
  compare: CompareSettings;
  /** Band analysis per spectrum id. Missing means the defaults. */
  bands: Record<string, BandSettings>;
  /** How far a peak may lie from a typical range or band to be suggested, cm⁻¹. */
  toleranceCm: number;
  /** Ratio of two bands compared across the samples; missing until chosen. */
  index?: BandIndexSettings | undefined;
  /** What was changed from sample to sample; missing until typed. */
  variable?: SampleVariable;
  /** Reference spectra the user loaded to compare with; missing until loaded. */
  references?: FtirSpectrum[];
}

export const initialFtirData: FtirData = {
  spectra: [],
  plot: { normalise: false, offsetPercent: 0, export: DEFAULT_EXPORT_SETTINGS },
  view: { quantity: 'absorbance' },
  processing: {},
  peaks: {},
  assignments: {},
  peakEdits: {},
  compare: DEFAULT_COMPARE_SETTINGS,
  bands: {},
  toleranceCm: DEFAULT_TOLERANCE_CM,
};

/** Version of the saved shape. Bump it, and add a migration, when the shape changes. */
export const FTIR_STATE_VERSION = 6;

/** Index of the Bands step, which version 1 did not have. */
const BANDS_STEP = 3;

/**
 * Upgrades version 1 (no band analysis and no Bands step), version 2 (no ATR correction),
 * version 3 (assignments without an id), version 4 (no hand-edited peaks and no comparison
 * settings) and version 5 (no reflectance choice, CO₂ line or band normalisation, all of which
 * get their defaults, which leave the processing as it was); newer or unknown versions are
 * discarded.
 */
export function migrateFtirData(
  saved: unknown,
  version: number,
): WizardState<FtirData> | undefined {
  if (version < 1 || version > 5 || !Number.isInteger(version)) return undefined;
  const state = saved as WizardState<Partial<FtirData>>;
  if (!state || typeof state !== 'object' || !state.data) return undefined;
  const upgraded = version === 5 ? state : migrateToV5(state, version);
  const processing: Record<string, FtirProcessing> = {};
  for (const [id, p] of Object.entries(upgraded.data.processing ?? {})) {
    const old = p as Omit<FtirProcessing, 'reflectance' | 'co2' | 'normalise'> & {
      normalise: { enabled: boolean; method: 'max' | 'minmax' };
    };
    processing[id] = {
      ...old,
      reflectance: DEFAULT_FTIR_PROCESSING.reflectance,
      co2: DEFAULT_FTIR_PROCESSING.co2,
      normalise: { ...old.normalise, band: DEFAULT_FTIR_PROCESSING.normalise.band },
    };
  }
  return {
    ...upgraded,
    data: { ...initialFtirData, ...upgraded.data, processing },
  } as WizardState<FtirData>;
}

function migrateToV5(
  state: WizardState<Partial<FtirData>>,
  version: number,
): WizardState<Partial<FtirData>> {
  if (version === 4) {
    return {
      ...state,
      data: { ...state.data, peakEdits: {}, compare: DEFAULT_COMPARE_SETTINGS },
    };
  }
  const assignments: Record<string, Assignment[]> = {};
  for (const [id, list] of Object.entries(state.data.assignments ?? {})) {
    assignments[id] = (list as Omit<Assignment, 'id'>[]).map((a) => ({
      id: newId(),
      wavenumber: a.wavenumber,
      label: a.label,
    }));
  }
  const shift = (step: number) => (version === 1 && step >= BANDS_STEP ? step + 1 : step);
  const processing: Record<string, FtirProcessing> = {};
  for (const [id, p] of Object.entries(state.data.processing ?? {})) {
    processing[id] = version === 3 ? p : { ...p, atr: DEFAULT_FTIR_PROCESSING.atr };
  }
  return {
    step: shift(state.step),
    furthest: shift(state.furthest),
    data: {
      ...initialFtirData,
      ...state.data,
      processing,
      assignments,
      bands: version === 1 ? {} : (state.data.bands ?? {}),
    },
  };
}

export const processingFor = (data: Pick<FtirData, 'processing'>, id: string): FtirProcessing =>
  data.processing[id] ?? DEFAULT_FTIR_PROCESSING;
export const peaksFor = (data: Pick<FtirData, 'peaks'>, id: string): PeakSettings =>
  data.peaks[id] ?? DEFAULT_PEAK_SETTINGS;

export const peakEditsFor = (data: Pick<FtirData, 'peakEdits'>, id: string): PeakEdits =>
  data.peakEdits[id] ?? NO_PEAK_EDITS;

export const bandsFor = (data: Pick<FtirData, 'bands'>, id: string): BandSettings =>
  data.bands[id] ?? DEFAULT_BAND_SETTINGS;

export function newId(): string {
  return crypto.randomUUID();
}

const EXAMPLE_NOTE =
  'Synthetic example, generated by this site from arbitrary band positions. It is not a measurement of any real material.';

/** Two synthetic example spectra: an absorbance spectrum with a sloped baseline, and its %T version without one. */
export function exampleSpectra(): FtirSpectrum[] {
  const grid = { startCm: 400, endCm: 4000, stepCm: 2 };
  const withBaseline = generateFtir({
    ...grid,
    bands: EXAMPLE_BANDS,
    baseline: { offset: 0.05, slope: 0.00006, curvature: 0.03 },
    noiseSeed: 21,
    noiseSd: 0.004,
  });
  const second = generateFtir({
    ...grid,
    bands: EXAMPLE_BANDS.slice(1, 5).map((b) => ({ ...b, height: b.height * 1.2 })),
    noiseSeed: 22,
    noiseSd: 0.004,
  });
  const make = (
    name: string,
    values: Float64Array,
    wavenumber: Float64Array,
    kind: FtirSpectrum['kind'],
    extra: string,
  ): FtirSpectrum => ({
    id: newId(),
    name,
    source: 'synthetic',
    wavenumber,
    values,
    kind,
    scale: 'percent',
    kindOrigin: 'generated',
    synthetic: true,
    notes: [{ level: 'info', text: `${EXAMPLE_NOTE} ${extra}` }],
  });
  return [
    make(
      'Example absorbance (synthetic)',
      withBaseline.absorbance,
      withBaseline.wavenumber,
      'absorbance',
      'It has a sloped, curved baseline, so try the baseline step.',
    ),
    make(
      'Example transmittance (synthetic)',
      transmittanceOf(second.absorbance),
      second.wavenumber,
      'transmittance',
      'Percent transmittance.',
    ),
  ];
}
