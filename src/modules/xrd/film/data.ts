import type { FilmFit } from '../../../core/xrd/film/fit';
import { DEFAULT_RADIATION, type RadiationSettings } from '../../../core/xrd/radiation';
import type { Pattern } from '../../../core/xrd/types';
import { DEFAULT_EXPORT_SETTINGS } from '../../../ui/plot/export';
import type { PlotSettings } from '../../../ui/plot/PlotPanel';

export type FilmMethod = 'xrr' | 'rocking' | 'epitaxy';

export const METHOD_LABELS: Record<FilmMethod, string> = {
  xrr: 'X-ray reflectivity (thickness, density, roughness)',
  rocking: 'Rocking curve (FWHM, dislocation density)',
  epitaxy: 'Epitaxial strain and superlattice period (typed peak positions)',
};

/** What the first column of the reflectivity file holds. */
export type XrrAxis = '2theta' | 'theta' | 'q';

/** One layer as typed; lengths in nm, density in g/cm³. The substrate has no thickness. */
export interface LayerInput {
  id: string;
  formula: string;
  density: number | null;
  thickness: number | null;
  roughness: number | null;
  fitDensity: boolean;
  fitThickness: boolean;
  fitRoughness: boolean;
}

export type RockingRole = 'tilt' | 'twist';

export interface RockingScan {
  id: string;
  pattern: Pattern;
  role: RockingRole;
}

/** Everything saved for a thin film analysis. */
export interface FilmData {
  method: FilmMethod;
  radiation: RadiationSettings;
  xrr: {
    scan: Pattern | null;
    axis: XrrAxis;
    /** Range fitted, 2θ in degrees (null: from the plateau, to the end). */
    fromDeg: number | null;
    toDeg: number | null;
    /** From the surface down. */
    layers: LayerInput[];
    substrate: LayerInput;
    /** Beam width and sample length, mm; empty for no footprint correction. */
    beamWidth: number | null;
    sampleLength: number | null;
    /** Resolution, FWHM in 2θ, degrees. */
    resolution: number | null;
    /** The last fit and the settings it was made with. */
    result: { key: string; fit: FilmFit } | null;
  };
  rocking: {
    scans: RockingScan[];
    /** FWHM of the instrument, degrees. */
    instrument: number | null;
    /** Burgers vectors, Å: screw (along the surface normal) and edge (in the plane). */
    screwA: number | null;
    edgeA: number | null;
  };
  epitaxy: {
    substrateA: number | null;
    l: number | null;
    substrateTwoTheta: number | null;
    filmTwoTheta: number | null;
    asymmetric: { h: number | null; k: number | null; l: number | null; twoTheta: number | null };
    poisson: number | null;
    /** Typed satellite positions, 2θ in degrees. */
    satellites: number[];
  };
  plot: PlotSettings;
}

export const newLayer = (id: string, formula = '', density: number | null = null): LayerInput => ({
  id,
  formula,
  density,
  thickness: null,
  roughness: 0.5,
  fitDensity: true,
  fitThickness: true,
  fitRoughness: true,
});

export const initialFilmData: FilmData = {
  method: 'xrr',
  radiation: DEFAULT_RADIATION,
  xrr: {
    scan: null,
    axis: '2theta',
    fromDeg: null,
    toDeg: null,
    layers: [newLayer('layer-1')],
    substrate: { ...newLayer('substrate', 'Si', 2.33), roughness: 0.3, fitDensity: false },
    beamWidth: null,
    sampleLength: null,
    resolution: null,
    result: null,
  },
  rocking: { scans: [], instrument: null, screwA: null, edgeA: null },
  epitaxy: {
    substrateA: null,
    l: 4,
    substrateTwoTheta: null,
    filmTwoTheta: null,
    asymmetric: { h: null, k: null, l: null, twoTheta: null },
    poisson: null,
    satellites: [],
  },
  plot: { normalise: false, offsetPercent: 0, export: DEFAULT_EXPORT_SETTINGS },
};

export const FILM_STATE_VERSION = 1;
