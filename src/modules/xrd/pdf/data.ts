import type { PdfFit } from '../../../core/xrd/pdf/fit';
import { DEFAULT_RADIATION, type RadiationSettings } from '../../../core/xrd/radiation';
import type { StoredStructure } from '../../../core/xrd/reference/types';
import type { Cell } from '../../../core/xrd/reference/powder';
import type { Pattern } from '../../../core/xrd/types';
import { DEFAULT_EXPORT_SETTINGS } from '../../../ui/plot/export';
import type { PlotSettings } from '../../../ui/plot/PlotPanel';

export interface PdfStructure {
  name: string;
  formula: string;
  crystalSystem: string;
  cell: Cell;
  structure: StoredStructure;
}

export interface PdfRefine {
  cell: boolean;
  u: boolean;
  qdamp: boolean;
  delta2: boolean;
  diameter: boolean;
}

/** Everything saved for a pair distribution analysis. */
export interface PdfData {
  /** A total scattering pattern, or a G(r) made elsewhere. */
  source: 'pattern' | 'gr';
  scan: Pattern | null;
  axis: '2theta' | 'q';
  container: Pattern | null;
  containerScale: number | null;
  composition: string;
  radiation: RadiationSettings;
  /** Corrections before the polynomial. */
  tube: boolean;
  muR: number | null;
  compton: boolean;
  /** Å⁻¹; null takes the range of the data. */
  qmin: number | null;
  qmax: number | null;
  rpoly: number | null;
  lorch: boolean;
  /** Å. */
  rmax: number | null;
  gr: { name: string; r: Float64Array; g: Float64Array; synthetic: boolean } | null;
  /** Qmax of a loaded G(r), Å⁻¹. */
  grQmax: number | null;
  structure: PdfStructure | null;
  fit: {
    rmin: number | null;
    rmax: number | null;
    qdamp: number | null;
    particle: boolean;
    /** Starting diameter, Å. */
    diameter: number | null;
    refine: PdfRefine;
    result: { key: string; fit: PdfFit } | null;
  };
  plot: PlotSettings;
}

export const initialPdfData: PdfData = {
  source: 'pattern',
  scan: null,
  axis: '2theta',
  container: null,
  containerScale: 1,
  composition: '',
  radiation: { ...DEFAULT_RADIATION, anode: 'Mo' },
  tube: true,
  muR: null,
  compton: true,
  qmin: null,
  qmax: null,
  rpoly: 0.9,
  lorch: false,
  rmax: 30,
  gr: null,
  grQmax: null,
  structure: null,
  fit: {
    rmin: 1.5,
    rmax: 20,
    qdamp: 0.03,
    particle: false,
    diameter: 50,
    refine: { cell: true, u: true, qdamp: false, delta2: false, diameter: true },
    result: null,
  },
  plot: { normalise: false, offsetPercent: 0, export: DEFAULT_EXPORT_SETTINGS },
};

export const PDF_STATE_VERSION = 1;
