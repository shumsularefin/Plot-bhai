import { ringLattice } from '../../core/saed/phases';
import {
  compareSpacings,
  samePhase,
  type DSpacingCheck,
  type MeasuredLine,
} from '../../core/saed/xrdCheck';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import { formatWithSigma } from '../../ui/format';
import type { ReportSection } from '../../ui/report/sampleReport';
import type { Candidate } from '../saed/analysis';
import type { SaedData } from '../saed/data';
import { assignmentFor } from '../xrd/assignment';
import type { XrdData } from '../xrd/data';
import { signedPercent, type SaedResults } from './saedPart';

const LIMITS =
  'Both techniques were first matched to a reference pattern, so agreement means they are consistent; it does not prove the phase. SAED samples a very small area, which may not represent the powder, and its calibration is usually good to about 1 to 2 %.';

const names = (phases: readonly ReferencePhase[]) =>
  [...new Set(phases.map((p) => p.name))].join(', ');

const measuredRings = (candidate: Candidate, spacings: readonly number[]): MeasuredLine[] =>
  candidate.match.rings.flatMap((r) => {
    const line = r.lines[0]?.line;
    return line ? [{ d: spacings[r.ring] as number, hkl: line.hkl }] : [];
  });

function spacingLine({ common, mean, sd, largest }: DSpacingCheck, tolerance: number): string {
  const spread = sd === null ? '' : `, standard deviation ${sd.toFixed(1)} %`;
  const seen = `${common.length} line${common.length === 1 ? ' was' : 's were'} measured by both. The d-spacings from SAED differ from those from XRD by ${signedPercent(mean)} on average (largest ${largest.toFixed(1)} %${spread})`;
  return largest <= tolerance
    ? `${seen}: they agree within the ${tolerance} % tolerance of the ring match.`
    : `${seen}: they do not all agree within the ${tolerance} % tolerance of the ring match. A mean difference with a small spread points to the SAED calibration; a large spread points to wrong assignments or a different cell.`;
}

/**
 * Compares the phases found by SAED with those assigned to each XRD pattern (method and limits in
 * core/saed/xrdCheck.ts). Empty when either technique has no phase to compare.
 */
export function saedXrdChecks(
  saed: SaedData,
  results: SaedResults | null,
  xrd: XrdData,
  xrdPhases: readonly ReferencePhase[] | null,
): ReportSection[] {
  if (!results?.spacings || !xrdPhases) return [];
  const { spacings } = results;
  const found = results.shown.filter((c) => c.match.explained > 0);
  if (found.length === 0) return [];
  const correctedTo = saed.calibrationCorrection?.phase;
  return xrd.patterns.flatMap((pattern) => {
    const assignment = assignmentFor(xrd, pattern.id, xrdPhases, false);
    const assigned = assignment?.phases.filter((p) => p.assigned > 0) ?? [];
    if (!assignment || assigned.length === 0) return [];
    const example =
      saed.image?.synthetic || pattern.synthetic
        ? ['Generated example data are part of this comparison, so it says nothing about a sample.']
        : [];
    const common = found.flatMap((c) => {
      const match = assigned.find((p) => samePhase(c.phase, p.phase));
      return match ? [{ candidate: c, match }] : [];
    });
    if (common.length === 0)
      return [
        {
          title: `SAED and XRD (${pattern.name}): no phase in common`,
          lines: [
            `SAED rings were matched to ${names(found.map((c) => c.phase))}, the XRD peaks to ${names(assigned.map((p) => p.phase))}. This alone is no contradiction: SAED samples a very small area, and XRD misses phases present in small amounts.`,
            ...example,
          ],
        },
      ];
    return common.map(({ candidate, match }) => {
      const { phase } = candidate;
      const lines = assignment.peaks.flatMap((p) =>
        p.phase?.id === match.phase.id && p.line ? [{ d: p.peak.d, hkl: p.line.hkl }] : [],
      );
      const check = compareSpacings(measuredRings(candidate, spacings), lines);
      const rings = ringLattice(phase, spacings, candidate.match);
      const powder = 'outcome' in match.lattice ? match.lattice.outcome : null;
      const edges =
        rings.ok && powder?.ok
          ? rings.fit.edges.flatMap((e) => {
              const x = powder.fit.edges.find((edge) => edge.name === e.name)?.a;
              return x
                ? [
                    `${e.name} = ${formatWithSigma(e.a.value, e.a.sigma)} Å from SAED and ${formatWithSigma(x.value, x.sigma)} Å from XRD (${signedPercent((100 * (e.a.value - x.value)) / x.value)}; the ± leaves out the calibration error).`,
                  ]
                : [];
            })
          : [];
      return {
        title: `SAED and XRD (${pattern.name}): ${phase.name} by both`,
        lines: [
          check
            ? spacingLine(check, saed.tolerancePercent)
            : 'No line was measured by both, so the d-spacings cannot be compared.',
          ...edges,
          ...(correctedTo
            ? [
                `The SAED calibration was corrected to fit ${correctedTo}, so ${correctedTo === phase.name ? 'this agreement was built in and is' : 'its d-spacings rest on that phase and are'} no independent check.`,
              ]
            : []),
          LIMITS,
          ...example,
        ],
      };
    });
  });
}
