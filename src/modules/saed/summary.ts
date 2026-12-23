import { useEffect } from 'preact/hooks';
import { saedMethodsText } from '../../core/saed/methods';
import { ringLattice } from '../../core/saed/phases';
import { phaseReference } from '../../core/xrd/reference/source';
import { formatWithSigma } from '../../ui/format';
import { SOFTWARE } from '../../ui/software';
import {
  effectiveCalibration,
  pixelSizeFromFile,
  type Candidate,
  type Profile,
  type Ring,
} from './analysis';
import { haloWindowOf, type RingSummary, type SaedData } from './data';
import { saedStore } from './store';

/**
 * Changed whenever the same settings give other rings than before, so that rings saved by an older
 * version are measured again instead of being reported. 2: the beam stop and a cut-off rise at the
 * start of the profile no longer give a ring.
 */
const ANALYSIS_VERSION = 2;

/** Everything the rings of a pattern depend on: the image, the centre, the settings and the edits. */
export function ringKey(data: SaedData): string {
  const { image, centre, distortion } = data;
  return JSON.stringify([
    ANALYSIS_VERSION,
    image?.sha256 ?? image?.id ?? null,
    centre && [centre.x, centre.y],
    Object.entries(data.profile).sort(([a], [b]) => a.localeCompare(b)),
    data.addedRings,
    data.removedRings,
    data.exactRings ?? [],
    distortion ? [distortion.ratio, distortion.azimuth] : null,
  ]);
}

/** The rings and the profile in the short form that is saved. */
export function summariseRings(
  data: SaedData,
  profile: Profile,
  rings: readonly Ring[],
  beamStop = false,
): RingSummary {
  const start = profile.r[0] as number;
  return {
    key: ringKey(data),
    beamStop,
    rings: rings.map(({ radius, height, fwhm, source }) => ({ radius, height, fwhm, source })),
    profile: {
      start,
      step: ((profile.r[profile.r.length - 1] as number) - start) / (profile.r.length - 1),
      // Four significant figures are plenty for a figure and keep the session file small.
      net: profile.net.map((v) => Number(v.toPrecision(4))),
    },
  };
}

/** The saved rings and profile, or null when there are none for the present settings. */
export function savedRings(data: SaedData): { profile: Profile; rings: Ring[] } | null {
  const saved = data.ringSummary;
  if (!saved || saved.key !== ringKey(data)) return null;
  const { start, step, net } = saved.profile;
  return {
    profile: {
      r: net.map((_, i) => start + i * step),
      value: net,
      background: new Float64Array(net.length),
      net,
    },
    rings: saved.rings.map((ring, i) => ({ ...ring, n: i + 1 })),
  };
}

/**
 * Keeps the rings on screen in the saved analysis for the sample report. Written to the store
 * itself, not through the wizard's update, because it is no edit of the user's that Undo should
 * step through.
 */
export function useSaveRings(
  data: SaedData,
  profile: Profile | null,
  rings: readonly Ring[],
  beamStop: boolean,
): void {
  useEffect(() => {
    if (!profile || data.ringSummary?.key === ringKey(data)) return;
    const summary = summariseRings(data, profile, rings, beamStop);
    saedStore.set((state) =>
      ringKey(state.data) === summary.key
        ? { ...state, data: { ...state.data, ringSummary: summary } }
        : state,
    );
  }, [data, profile, rings, beamStop]);
}

/**
 * The methods text of a calibrated pattern; null without a centre or a calibration. `beamStop`:
 * one was found and left out; by default as saved with the rings.
 */
export function saedMethods(
  data: SaedData,
  rings: readonly Ring[],
  spacings: readonly number[] | null,
  shown: readonly Candidate[],
  beamStop = data.ringSummary?.beamStop ?? false,
): string | null {
  if (!data.centre || !spacings) return null;
  return saedMethodsText({
    software: SOFTWARE,
    synthetic: data.image?.synthetic ?? false,
    centre: { ...data.centre, points: data.ringPoints.length },
    statistic: data.profile.statistic,
    binWidth: data.profile.binWidth,
    backgroundWidth: data.profile.backgroundWidth,
    haloWindow: (data.profile.removeHalo ?? true) ? haloWindowOf(data) : null,
    annotationsMasked: data.profile.maskAnnotations ?? true,
    beamStopMasked: beamStop,
    distortion: data.distortion ?? null,
    calibration: effectiveCalibration(data),
    calibrationFromFile: pixelSizeFromFile(data),
    correction: data.calibrationCorrection ?? null,
    spacings,
    addedByHand: rings.filter((r) => r.source === 'added').length,
    tolerancePercent: data.tolerancePercent,
    phases: shown.map((c) => {
      const lattice = ringLattice(c.phase, spacings, c.match);
      return {
        name: c.phase.name,
        formula: c.phase.formula,
        source: phaseReference(c.phase),
        explained: c.match.rings.filter((r) => r.lines.length > 0).length,
        total: spacings.length,
        fromStructure: c.fromStructure,
        cell: lattice.ok
          ? lattice.fit.edges
              .map((e) => `${e.name} = ${formatWithSigma(e.a.value, e.a.sigma)} Å`)
              .join(', ')
          : null,
      };
    }),
  });
}
