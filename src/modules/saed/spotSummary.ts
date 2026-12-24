import { useEffect } from 'preact/hooks';
import { calibrationText } from '../../core/saed/methods';
import { spotMethodsText } from '../../core/saed/spotMethods';
import { formatAxis, type ZoneSolution } from '../../core/saed/zoneAxis';
import { formatHkl } from '../../core/xrd/reference/hkl';
import { phaseReference } from '../../core/xrd/reference/source';
import type { ReportSection } from '../../ui/report/sampleReport';
import { SOFTWARE } from '../../ui/software';
import type { DecodedImage } from '../particles/decode';
import { effectiveCalibration, pixelSizeFromFile } from './analysis';
import { spotDataOf, type SaedData, type SpotSummary } from './data';
import { signed, solutionName, type useSolutions, type useSpots } from './spotAnalysis';
import { saedStore } from './store';

type Analysis = ReturnType<typeof useSpots>;
type Solutions = ReturnType<typeof useSolutions>;

/** Everything the result of a spot pattern depends on. */
export function spotKey(data: SaedData): string {
  const { image, centre } = data;
  return JSON.stringify([
    image?.sha256 ?? image?.id ?? null,
    centre && [centre.x, centre.y],
    spotDataOf(data),
    data.calibration,
    data.scaleBar,
    data.calibrationCorrection ?? null,
    data.phases.map((p) => p.id),
    data.shown,
  ]);
}

/** The methods text of a spot pattern; null when no lattice was found. */
export function spotMethods(
  image: DecodedImage,
  data: SaedData,
  { search, spots, lattice, scale }: Analysis,
  { chosen, equals }: Solutions,
): string | null {
  if (!search || !lattice) return null;
  const kept = spotDataOf(data);
  return spotMethodsText({
    software: SOFTWARE,
    synthetic: data.image?.synthetic ?? false,
    centre: lattice.centre,
    window: search.window / image.workScale,
    spots: spots.length,
    addedByHand: spots.filter((s) => s.source === 'added').length,
    removedByHand: kept.removed.length,
    explained: lattice.explained,
    rms: lattice.rms,
    calibration: scale ? effectiveCalibration(data) : null,
    calibrationFromFile: pixelSizeFromFile(data),
    correction: scale ? (data.calibrationCorrection ?? null) : null,
    scaleTolerancePercent: kept.scaleTolerancePercent,
    phases: data.phases
      .filter((p) => data.shown.includes(p.id))
      .map((p) => ({ name: p.name, formula: p.formula, source: phaseReference(p) })),
    solution: chosen && {
      phase: chosen.phase.name,
      axis: formatAxis(chosen.axis),
      matched: chosen.matched,
      byDoubleDiffraction: chosen.byDoubleDiffraction,
      meanMisfit: chosen.meanMisfit,
      scale: chosen.scale,
      impliedPerPixel: chosen.impliedPerPixel === null ? null : chosen.impliedPerPixel * 10,
      equals: equals.filter((s) => s !== chosen).map(solutionName),
      chosenAgainst: !equals.includes(chosen),
      otherLabels: chosen.otherLabels,
    },
  });
}

/** The zone axis with how well it fits and what the pattern cannot decide. */
function axisSection(
  data: SaedData,
  s: ZoneSolution,
  equals: readonly ZoneSolution[],
): ReportSection {
  const largest = (f: (m: ZoneSolution['spots'][number]) => number) =>
    Math.max(0, ...s.spots.map((m) => Math.abs(f(m))));
  const others = equals.filter((e) => e !== s).map(solutionName);
  const correction = data.calibrationCorrection;
  const lines = [
    `${s.matched} of ${s.total} spots match, with a mean misfit of ${s.meanMisfit.toFixed(2)} % of their distance from the direct beam. The largest deviations of a spot are ${largest((m) => m.dDeviation).toFixed(1)} % in d and ${largest((m) => m.angleDeviation).toFixed(1)}° in direction.`,
    s.fromStructure
      ? s.missing === 0
        ? 'Every strong calculated spot was found.'
        : `${s.missing} of ${s.strong} strong calculated spots were not found.`
      : 'The phase has no atom positions, so missing strong spots cannot be judged.',
    s.impliedPerPixel === null
      ? `Distances were converted with ${calibrationText(effectiveCalibration(data), pixelSizeFromFile(data))}. The measured reciprocal spacings are ${s.scale.toFixed(3)} times those calculated.`
      : `The pattern is not calibrated: only ratios of distances and angles were used. The solution implies ${(s.impliedPerPixel * 10).toPrecision(4)} nm⁻¹ per pixel.`,
    'The indices are known only up to a turn by 180° about the zone axis: (h k l) and (−h −k −l) can be exchanged on all spots together.',
  ];
  if (correction && s.impliedPerPixel === null)
    lines.push(
      `Warning: every d was multiplied by ${correction.factor.toFixed(3)} to fit ${correction.phase}. The match with ${correction.phase} is therefore not independent evidence for it.`,
    );
  if (others.length > 0)
    lines.push(
      equals.includes(s)
        ? `Warning: ${others.join(', ')} ${others.length === 1 ? 'fits' : 'fit'} about equally well. This pattern alone cannot decide between them.`
        : `Warning: this solution was chosen by hand. ${others.join(', ')} ${others.length === 1 ? 'fits' : 'fit'} better.`,
    );
  if (s.otherLabels > 0)
    lines.push(
      `Warning: the spots can be labelled in ${s.otherLabels + 1} ways along this axis that symmetry does not make equal and that fit about as well.`,
    );
  if (s.byDoubleDiffraction > 0)
    lines.push(
      `${s.byDoubleDiffraction} matched spot${s.byDoubleDiffraction === 1 ? ' has' : 's have'} no calculated intensity and can appear by double diffraction.`,
    );
  return {
    title: `Zone axis ${formatAxis(s.axis)} of ${s.phase.name} (${s.phase.formula}, ${phaseReference(s.phase)})`,
    lines,
  };
}

/** What the sample report says about a spot pattern. */
export function summariseSpots(
  image: DecodedImage,
  data: SaedData,
  analysis: Analysis,
  solutions: Solutions,
): SpotSummary {
  const { spots, lattice } = analysis;
  const { chosen, equals } = solutions;
  const summary: SpotSummary = {
    key: spotKey(data),
    results: [],
    missing: [],
    methods: spotMethods(image, data, analysis, solutions) ?? '',
  };
  if (!lattice) {
    summary.missing.push('No lattice fits the spots, so the pattern is not indexed.');
    return summary;
  }
  if (!chosen) {
    summary.missing.push(
      'The spots are not indexed: no zone axis of a phase ticked in the Index step fits them, or no phase is ticked.',
    );
    summary.results.push({
      title: 'Lattice of the spots',
      lines: [
        `${lattice.explained} of ${spots.length} spots lie on one lattice: |g2|/|g1| = ${(lattice.lengthB / lattice.lengthA).toFixed(4)}, angle ${lattice.angle.toFixed(2)}°.`,
      ],
    });
    return summary;
  }
  const left = spots.length - chosen.spots.length;
  summary.results.push(axisSection(data, chosen, equals), {
    title: `Indexed spots (${chosen.spots.length})`,
    lines:
      left > 0
        ? [
            `${left} spot${left === 1 ? ' is' : 's are'} not explained: another crystal, a twin or an artefact.`,
          ]
        : [],
    table: {
      header: ['Spot', '(hkl)', 'd measured (Å)', 'd calculated (Å)', 'Δd/d (%)', 'Δ angle (°)'],
      rows: chosen.spots.map((m) => [
        `${spots[m.spot]?.n ?? ''}${m.status === 'double' ? ' (double diffraction)' : m.status === 'forbidden' ? ' (forbidden)' : ''}`,
        formatHkl([m.hkl]),
        m.dObs.toFixed(3),
        m.dCalc.toFixed(3),
        signed(m.dDeviation, 2),
        signed(m.angleDeviation, 2),
      ]),
    },
  });
  return summary;
}

/** Keeps the result on screen in the saved analysis, as useSaveRings does for the rings. */
export function useSaveSpots(
  image: DecodedImage,
  data: SaedData,
  analysis: Analysis,
  solutions: Solutions,
): void {
  useEffect(() => {
    if (data.spotSummary?.key === spotKey(data)) return;
    const summary = summariseSpots(image, data, analysis, solutions);
    saedStore.set((state) =>
      spotKey(state.data) === summary.key
        ? { ...state, data: { ...state.data, spotSummary: summary } }
        : state,
    );
  }, [image, data, analysis, solutions]);
}
