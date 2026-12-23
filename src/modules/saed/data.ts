import type { SaedCalibration } from '../../core/saed/calibration';
import type { Distortion } from '../../core/saed/ellipse';
import { DEFAULT_TOLERANCE_PERCENT } from '../../core/saed/phases';
import type { RadialStatistic } from '../../core/saed/radial';
import { DEFAULT_RING_SEARCH } from '../../core/saed/rings';
import type { Point } from '../../core/particles/geometry';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import { DEFAULT_EXPORT_SETTINGS } from '../../ui/plot/export';
import type { PlotSettings } from '../../ui/plot/PlotPanel';
import type { WizardState } from '../../ui/wizard/types';
import type { ImageInfo } from '../particles/data';
import type { ImageDisplay } from '../particles/display';

export type { ImageInfo };

/** How the centre was set, for the methods text. */
export type CentreMethod = 'auto' | 'circle' | 'click' | 'typed';

export interface SaedCentre {
  /** Original image pixels, continuous coordinates. */
  x: number;
  y: number;
  method: CentreMethod;
  /** Relative asymmetry left after the automatic search (0 = perfectly symmetric), when auto. */
  asymmetry?: number;
}

export interface ProfileSettings {
  /** Bin width, original pixels. */
  binWidth: number;
  statistic: RadialStatistic;
  /** Half width of the SNIP background filter, original pixels. */
  backgroundWidth: number;
  prominencePercent: number;
  minSnr: number;
  /** Rings inside this radius (original pixels) are not searched; null = 2.5 % of the short side. */
  innerRadius: number | null;
  /**
   * Subtract the diffuse halo before averaging (white top-hat), for spotty patterns. Missing in
   * sessions saved before the option existed, which did not (false).
   */
  removeHalo?: boolean;
  /** Window of the top-hat, original pixels; null = 2 % of the short side. */
  haloWindow?: number | null;
  /** Leave burned-in scale bars and labels out of the profile (default true). */
  maskAnnotations?: boolean;
  /** Leave the beam stop out of the profile (default true). */
  maskBeamStop?: boolean;
}

export const DEFAULT_PROFILE: ProfileSettings = {
  binWidth: 1,
  statistic: 'mean',
  backgroundWidth: 25,
  prominencePercent: DEFAULT_RING_SEARCH.prominencePercent,
  minSnr: DEFAULT_RING_SEARCH.minSnr,
  innerRadius: null,
  removeHalo: true,
  haloWindow: null,
  maskAnnotations: true,
  maskBeamStop: true,
};

/**
 * The rings as the results steps last showed them. Finding them needs the image, which is not in
 * the session file and may be gone from the browser, so they are kept for the sample report.
 */
export interface RingSummary {
  /** The settings the rings were found with (ringKey in summary.ts); another key means out of date. */
  key: string;
  /** True when a beam stop was found and left out of the profile. */
  beamStop?: boolean;
  /** Radii and widths in original pixels, from the centre outwards. */
  rings: {
    radius: number;
    height: number;
    fwhm: number | null;
    source: 'auto' | 'added' | 'exact';
  }[];
  /** The background-subtracted radial profile at radii start, start + step, … (original pixels). */
  profile: { start: number; step: number; net: Float64Array };
}

export interface SaedData {
  image: ImageInfo | null;
  centre: SaedCentre | null;
  /** Points clicked on one ring for the circle fit, original pixels. */
  ringPoints: Point[];
  profile: ProfileSettings;
  /** Rings added by clicking the profile, radius in original pixels. */
  addedRings: number[];
  /** Automatically found rings the user removed, radius in original pixels. */
  removedRings: number[];
  /** Rings placed or moved by hand at an exact radius (not snapped to a peak), original pixels. */
  exactRings?: number[];
  /**
   * Elliptical distortion that is corrected, as measured when the correction was switched on. Null
   * or absent: rings are taken as circles.
   */
  distortion?: (Distortion & { ratioError: number; azimuthError: number }) | null;
  /** How bright the pattern is drawn on screen; it changes nothing else (default normal). */
  display?: ImageDisplay;
  calibration: SaedCalibration;
  /** The scale bar drawn on the image (original pixels), for the scale-bar calibration. */
  scaleBar: { p1: Point; p2: Point } | null;
  /** Candidate phases (from COD or CIF files), with their structures. */
  phases: ReferencePhase[];
  /** Ids of the candidates drawn on the plot and the image and used in the table. */
  shown: string[];
  tolerancePercent: number;
  /**
   * A correction applied on top of the calibration: every d is multiplied by `factor`, chosen to
   * fit the named phase (see calibrationCheck). Null or absent: the calibration as given.
   */
  calibrationCorrection?: { factor: number; phase: string } | null;
  /** Kept for the sample report. Missing in sessions saved before it existed. */
  ringSummary?: RingSummary | null;
  plot: PlotSettings;
}

export const initialSaedData: SaedData = {
  image: null,
  centre: null,
  ringPoints: [],
  profile: DEFAULT_PROFILE,
  addedRings: [],
  removedRings: [],
  exactRings: [],
  distortion: null,
  calibration: { kind: 'none' },
  scaleBar: null,
  phases: [],
  shown: [],
  tolerancePercent: DEFAULT_TOLERANCE_PERCENT,
  calibrationCorrection: null,
  ringSummary: null,
  plot: { normalise: false, offsetPercent: 0, export: DEFAULT_EXPORT_SETTINGS },
};

export const SAED_STATE_VERSION = 1;

/** Only one version so far: keeps a saved state of this version, discards anything else. */
export function migrateSaedData(
  saved: unknown,
  version: number,
): WizardState<SaedData> | undefined {
  if (version !== SAED_STATE_VERSION) return undefined;
  const state = saved as WizardState<SaedData> | undefined;
  if (!state || typeof state !== 'object' || !state.data) return undefined;
  return { ...state, data: { ...initialSaedData, ...state.data } };
}

/** Inner search radius in original pixels: the setting, or 2.5 % of the short side. */
export function innerRadiusOf(data: Pick<SaedData, 'profile' | 'image'>): number {
  if (data.profile.innerRadius !== null) return data.profile.innerRadius;
  const info = data.image;
  return info ? Math.round(0.025 * Math.min(info.width, info.height)) : 0;
}

/** Top-hat window in original pixels: the setting, or 2 % of the short side (at least 9). */
export function haloWindowOf(data: Pick<SaedData, 'profile' | 'image'>): number {
  const set = data.profile.haloWindow;
  if (set !== null && set !== undefined) return set;
  const info = data.image;
  return info ? Math.max(9, Math.round(0.02 * Math.min(info.width, info.height))) : 15;
}
