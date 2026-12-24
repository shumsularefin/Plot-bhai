import type { AveragingModel, CubicStiffness } from '../../../core/xrd/stress/elastic';
import type { TiltMode } from '../../../core/xrd/stress/lpa';
import type { ProfileKind } from '../../../core/xrd/peaks/profiles';
import { DEFAULT_RADIATION, type RadiationSettings } from '../../../core/xrd/radiation';
import type { Pattern } from '../../../core/xrd/types';
import { DEFAULT_EXPORT_SETTINGS } from '../../../ui/plot/export';
import type { PlotSettings } from '../../../ui/plot/PlotPanel';

/** One tilt: a measured pattern, or a peak position typed from another program. */
export interface StressTilt {
  id: string;
  name: string;
  pattern: Pattern | null;
  /** Peak position 2θ and its uncertainty, degrees, for a typed row. */
  typedTwoTheta: number | null;
  typedSigma: number | null;
  psiDeg: number | null;
  /** Whether ψ was read from the file. */
  psiFromFile: boolean;
}

export interface StressData {
  tilts: StressTilt[];
  radiation: RadiationSettings;
  mode: TiltMode;
  /** Divide by the LPA factor before fitting. */
  lpa: boolean;
  profile: ProfileKind;
  /** Range fitted, degrees 2θ (null: the whole of each pattern). */
  fromDeg: number | null;
  toDeg: number | null;
  hkl: [number, number, number];
  constants: {
    by: 'crystal' | 'typed';
    material: string;
    stiffness: CubicStiffness;
    model: AveragingModel;
    /** Typed S1 and ½S2, TPa⁻¹. */
    s1: number | null;
    halfS2: number | null;
  };
  /** Typed strain-free spacing, Å, or null to use d at ψ = 0. */
  d0: number | null;
  plot: PlotSettings;
}

export const initialStressData: StressData = {
  tilts: [],
  radiation: { ...DEFAULT_RADIATION, anode: 'Cr' },
  mode: 'chi',
  lpa: true,
  profile: 'pseudo-voigt',
  fromDeg: null,
  toDeg: null,
  hkl: [2, 1, 1],
  constants: {
    by: 'crystal',
    material: 'fe-alpha',
    stiffness: { c11: 231.4, c12: 134.7, c44: 116.4 },
    model: 'kroner',
    s1: null,
    halfS2: null,
  },
  d0: null,
  plot: { normalise: false, offsetPercent: 0, export: DEFAULT_EXPORT_SETTINGS },
};

export const STRESS_STATE_VERSION = 1;
