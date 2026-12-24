import { calibrationText } from '../../core/saed/methods';
import { ringLattice } from '../../core/saed/phases';
import { formatHkl } from '../../core/xrd/reference/hkl';
import { phaseReference } from '../../core/xrd/reference/source';
import { formatWithSigma } from '../../ui/format';
import { DEFAULT_EXPORT_SETTINGS, renderSvgString } from '../../ui/plot/export';
import { xExtent } from '../../ui/plot/series';
import type { ReportPart, ReportSection } from '../../ui/report/sampleReport';
import {
  candidateCalibration,
  effectiveCalibration,
  pixelSizeFromFile,
  rankCandidates,
  ringSpacings,
  scaleOf,
  type Candidate,
  type Profile,
  type Ring,
} from '../saed/analysis';
import type { SaedData } from '../saed/data';
import { axisLabels, phaseLanes, plotX, ringLabels } from '../saed/SaedPlot';
import { spotKey } from '../saed/spotSummary';
import { savedRings, saedMethods } from '../saed/summary';
import type { RadiusScale } from '../../core/saed/calibration';

export const SAED_TOOL = 'SAED ring patterns';
export const SAED_SPOT_TOOL = 'SAED spot patterns';

/** Said wherever a cell or a d-spacing from SAED is given. */
export const SAED_CALIBRATION_NOTE =
  'The ± is the scatter of the rings only. The calibration of an SAED pattern is usually good to about 1 to 2 %, and an error in it moves every d-spacing by the same factor.';

/** A relative difference with its sign, to 0.1 %; no sign when it rounds to zero. */
export function signedPercent(v: number): string {
  const text = Math.abs(v).toFixed(1);
  return `${text === '0.0' ? '' : v < 0 ? '−' : '+'}${text} %`;
}

/**
 * True for an analysis of a ring pattern. Spot patterns (`mode` "spots") have a part of their own;
 * a kind this version does not know is left out rather than misread.
 */
export function isRingAnalysis(data: SaedData): boolean {
  const mode = (data as { mode?: unknown }).mode;
  return mode === undefined || mode === null || mode === 'rings';
}

export interface SaedResults {
  profile: Profile;
  rings: Ring[];
  scale: RadiusScale | null;
  /** d-spacings, Å, in the order of the rings; null without a calibration. */
  spacings: number[] | null;
  /** The phases ticked in the tool, matched to the rings, best first. */
  shown: Candidate[];
}

/** The results of the tool recalculated from the saved rings, without the image; null when none are saved. */
export function saedResults(data: SaedData): SaedResults | null {
  if (!isRingAnalysis(data) || !data.image || !data.centre) return null;
  const saved = savedRings(data);
  if (!saved) return null;
  const scale = scaleOf(data);
  const spacings = ringSpacings(saved.rings, scale);
  const shown = spacings
    ? rankCandidates(data.phases, spacings, data.tolerancePercent).filter((c) =>
        data.shown.includes(c.phase.id),
      )
    : [];
  return { ...saved, scale, spacings, shown };
}

/**
 * The SAED part of the sample report: the same numbers as the tool's phase and export steps.
 * Null when no ring pattern is open. Works without the image, from the rings the tool saved when
 * its results were last on screen; what is missing is said in plain words.
 */
export function saedPart(data: SaedData, results: SaedResults | null): ReportPart | null {
  if (data.mode === 'spots') return spotPart(data);
  if (!isRingAnalysis(data) || !data.image) return null;
  const part: ReportPart = {
    tool: SAED_TOOL,
    data: [data.image.name],
    example: data.image.synthetic,
    results: [],
    missing: [],
    methods: '',
  };
  const missing = part.missing as string[];
  if (!results) {
    missing.push(
      data.centre
        ? 'The rings are not saved with this analysis, or a setting changed after they were. Open the Export step of the SAED tool once, with the image loaded: the rings are then kept for this report, also without the image.'
        : 'The centre of the pattern is not set yet, so no rings were measured.',
    );
    return part;
  }
  const { rings, scale, spacings, shown } = results;
  if (rings.length === 0) missing.push('No rings were found.');
  if (!spacings)
    missing.push(
      'The pattern is not calibrated, so there are no d-spacings and no phase match. The radii are in pixels of the image.',
    );
  else if (shown.length === 0)
    missing.push(
      'No candidate phase is ticked in the Phases step, so the rings are not assigned to lattice planes.',
    );

  if (rings.length > 0) part.results.push(ringTable(data, rings, spacings, shown));
  if (spacings) {
    part.results.push(calibrationSection(data));
    for (const c of shown) part.results.push(phaseSection(data, c, spacings));
    part.figure = {
      svg: figureSvg(results),
      caption: `Radial profile of ${data.image.name} with the background subtracted, rings labelled with d (Å)${shown.length > 0 ? `, and the lines calculated for ${shown.map((c) => c.phase.name).join(', ')}` : ''}.${scale && data.image.synthetic ? ' Synthetic example, not a measurement.' : ''}`,
    };
  }
  part.methods = saedMethods(data, rings, spacings, shown) ?? '';
  return part;
}

/** The zone axis and the indexed spots of a single crystal, as the tool last showed them. */
function spotPart(data: SaedData): ReportPart | null {
  if (!data.image) return null;
  const saved = data.spotSummary?.key === spotKey(data) ? data.spotSummary : null;
  return {
    tool: SAED_SPOT_TOOL,
    data: [data.image.name],
    example: data.image.synthetic,
    results: saved?.results ?? [],
    missing: saved?.missing ?? [
      'The indexed spots are not saved with this analysis, or a setting changed after they were. Open the Index step of the SAED tool once, with the image loaded: the result is then kept for this report, also without the image.',
    ],
    methods: saved?.methods ?? '',
  };
}

function ringTable(
  data: SaedData,
  rings: readonly Ring[],
  spacings: readonly number[] | null,
  shown: readonly Candidate[],
): ReportSection {
  const distortion = data.distortion ?? null;
  const unexplained = rings.filter((_, i) =>
    shown.every((c) => (c.match.rings[i]?.lines.length ?? 0) === 0),
  );
  return {
    title: `Rings (${rings.length})`,
    lines: [
      ...(distortion
        ? [
            `Measured after correcting an elliptical distortion of the pattern: long axis / short axis ${distortion.ratio.toFixed(4)} ± ${distortion.ratioError.toFixed(4)}, long axis at ${distortion.azimuth.toFixed(1)} ± ${distortion.azimuthError.toFixed(1)}° anticlockwise from horizontal.`,
          ]
        : []),
      ...(shown.length > 0
        ? [
            'Δd/d is (measured − reference) / reference.',
            ...(unexplained.length > 0
              ? [
                  `Warning: no line of the phases compared lies at ring${unexplained.length === 1 ? '' : 's'} ${unexplained.map((r) => r.n).join(', ')}: an artefact, or another phase.`,
                ]
              : []),
          ]
        : []),
    ],
    table: {
      header: [
        'Ring',
        spacings ? 'd measured (Å)' : 'Radius (pixels)',
        ...shown.map((c) => `${c.phase.name}: (hkl), d (Å), Δd/d`),
      ],
      rows: rings.map((ring, i) => [
        `${ring.n}${ring.source === 'auto' ? '' : ' (by hand)'}`,
        spacings ? (spacings[i] as number).toFixed(3) : ring.radius.toFixed(1),
        ...shown.map((c) => {
          const lines = c.match.rings[i]?.lines ?? [];
          return lines.length === 0
            ? 'no line'
            : lines
                .map(
                  (m) =>
                    `${formatHkl(m.line.hkl)} ${m.line.d.toFixed(3)}, ${signedPercent(m.differencePercent)}`,
                )
                .join('; ');
        }),
      ]),
    },
  };
}

function calibrationSection(data: SaedData): ReportSection {
  const cal = effectiveCalibration(data);
  const correction = data.calibrationCorrection;
  return {
    title: 'Calibration used',
    lines: [
      `Radii converted to d with ${calibrationText(cal, pixelSizeFromFile(data))}.`,
      ...(correction
        ? [
            `Warning: every d was then multiplied by ${correction.factor.toFixed(3)} to fit ${correction.phase}. The match with ${correction.phase} is therefore not independent evidence for it.`,
          ]
        : []),
      ...(cal.kind === 'ring'
        ? [
            'Warning: the scale rests on one ring taken as known. If that ring belongs to the sample itself, the match with its phase is not independent evidence.',
          ]
        : []),
    ],
  };
}

function phaseSection(
  data: SaedData,
  candidate: Candidate,
  spacings: readonly number[],
): ReportSection {
  const { phase, match, fromStructure } = candidate;
  const explained = match.rings.filter((r) => r.lines.length > 0).length;
  const lattice = ringLattice(phase, spacings, match);
  const check = data.calibrationCorrection
    ? null
    : candidateCalibration(candidate, spacings, data.tolerancePercent);
  const lines = [
    `Explains ${explained} of ${spacings.length} rings within ${data.tolerancePercent} % in d${match.meanDifference === null ? '' : `, mean |Δd/d| ${match.meanDifference < 0.05 ? 'below 0.1' : match.meanDifference.toFixed(1)} %`}.`,
    fromStructure
      ? `${match.missing.length} of its ${match.strongInRange} strong lines in the measured range have no ring${match.missing.length > 0 ? `: ${match.missing.map((l) => `${formatHkl(l.hkl.slice(0, 1))} at ${l.d.toFixed(3)} Å`).join(', ')}` : ''}.`
      : 'Compared by line positions only: its structure is not known, so missing strong lines cannot be judged.',
    lattice.ok
      ? `Cell from the rings: ${lattice.fit.edges.map((e) => `${e.name} = ${formatWithSigma(e.a.value, e.a.sigma)} Å (reference ${phase.cell[e.name].toFixed(4)} Å)`).join(', ')}, from ${lattice.fit.n} rings. ${SAED_CALIBRATION_NOTE}`
      : `No cell from the rings: ${lattice.reason}`,
  ];
  if (explained < 3)
    lines.push(
      'Warning: fewer than three rings match, too few to identify a phase. Many phases have lines there.',
    );
  if (check)
    lines.push(
      `Warning: the phase fits much better with every d multiplied by ${check.factor.toFixed(3)}, so check the calibration.`,
    );
  return {
    title: `Phase match: ${phase.name} (${phase.formula}, ${phaseReference(phase)})`,
    lines,
  };
}

/** The figure of the tool's export step, at double column width. */
function figureSvg({ profile, rings, scale, shown }: SaedResults): string {
  const series = [
    {
      id: 'net',
      name: 'Radial profile − background',
      x: profile.r.map((r) => plotX(r, scale)),
      y: profile.net,
      readoutY: profile.net,
      readoutUnit: 'grey level',
      colorIndex: 0,
    },
  ];
  const lanes = phaseLanes(profile, scale, shown);
  return renderSvgString(
    series,
    xExtent(series),
    axisLabels(scale),
    { ...DEFAULT_EXPORT_SETTINGS, preset: 'double', heightMm: 90 + 10 * lanes.length },
    undefined,
    undefined,
    ringLabels(profile, rings, scale, 'd'),
    lanes,
  );
}
