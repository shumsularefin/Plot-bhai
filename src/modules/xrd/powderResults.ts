import dispersionTable from '../../../data/reference/anomalous-dispersion.json';
import scattering from '../../../data/reference/scattering-factors.json';
import {
  rFactors,
  volumeFractions,
  type VolumeFraction,
} from '../../core/xrd/analysis/directComparison';
import {
  stackingFaults,
  twinFaults,
  type StackingFaults,
} from '../../core/xrd/analysis/stackingFaults';
import {
  thermalExpansion,
  type ExpansionOutcome,
  type ExpansionPoint,
} from '../../core/xrd/analysis/thermalExpansion';
import { vegardComposition, type VegardOutcome } from '../../core/xrd/analysis/vegard';
import { instrumentWidth } from '../../core/xrd/instrument/curve';
import { ANODES } from '../../core/xrd/radiation';
import {
  extrapolateLattice,
  type ExtrapolationKind,
  type ExtrapolationOutcome,
} from '../../core/xrd/reference/extrapolate';
import { formatHkl } from '../../core/xrd/reference/hkl';
import type { LatticeFit } from '../../core/xrd/reference/lattice';
import type { FormFactors } from '../../core/xrd/reference/powder';
import type { ReferencePhase } from '../../core/xrd/reference/types';
import { dispersionFor, type DispersionFile } from '../../core/xrd/rietveld/dispersion';
import { polarisation } from '../../core/xrd/rietveld/sample';
import { labelUnit, valueFromName } from '../../core/xrd/rietveld/sequential';
import type { Estimate } from '../../core/xrd/size/methods';
import {
  sameDirection,
  warrenAverbach,
  type OrderPeak,
  type WarrenAverbachOutcome,
} from '../../core/xrd/size/warrenAverbach';
import { formatWithSigma } from '../../ui/format';
import {
  assignmentFor,
  type AssignmentResult,
  type LatticeSummary,
  type PhaseAssignment,
} from './assignment';
import { makeTable, type CsvTable } from './csv';
import { DEFAULT_OPTICS, type PowderResult, type PowderSettings, type XrdData } from './data';
import { instrumentModel } from './instrument';
import { polarisationOf } from './rietveldSettings';
import { DEFAULT_SERIES, seriesValue } from './seriesReport';

/**
 * The extra results of the Results step, from the fitted and assigned peaks: precise lattice
 * parameter, composition by Vegard's law, volume fractions by direct comparison, Warren-Averbach,
 * fcc stacking faults and thermal expansion. The science is in src/core/xrd; here the inputs are
 * collected from the session, and the tables and methods sentences are written.
 */

export const EXTRAPOLATION_NAMES: Record<ExtrapolationKind, string> = {
  'nelson-riley': 'Nelson–Riley function',
  'bradley-jay': 'cos²θ (Bradley and Jay)',
  displacement: 'Sample displacement, cos²θ/sin θ',
  zero: 'Zero error of 2θ, cot θ',
};
export const EXTRAPOLATION_KINDS = Object.keys(EXTRAPOLATION_NAMES) as ExtrapolationKind[];

export const powderOf = (data: XrdData): PowderSettings => data.powder ?? {};
export const isReported = (data: XrdData, result: PowderResult): boolean =>
  powderOf(data).report?.includes(result) ?? false;

const lambdaOf = (data: XrdData) => ANODES[data.radiation.anode].kAlpha1;

/** The lattice summary of a phase whose cell could be refined, or null. */
export const latticeOf = (p: PhaseAssignment): LatticeSummary | null =>
  'outcome' in p.lattice ? p.lattice : null;

/** The cell of one phase corrected for the chosen systematic error, and the misfit of each choice. */
export function preciseLattice(
  data: XrdData,
  lattice: LatticeSummary,
): { kind: ExtrapolationKind; outcome: ExtrapolationOutcome; rms: Record<string, number> } {
  const run = (kind: ExtrapolationKind) =>
    extrapolateLattice(lattice.system, lattice.peaks, lambdaOf(data), kind);
  const kind = powderOf(data).extrapolation ?? 'nelson-riley';
  const rms = Object.fromEntries(
    EXTRAPOLATION_KINDS.map((k) => {
      const o = run(k);
      return [k, o.ok ? o.result.fit.rms : NaN];
    }),
  );
  return { kind, outcome: run(kind), rms };
}

export interface CellParameter {
  key: string;
  label: string;
  unit: string;
  value: Estimate;
}

/** Edges, β and volume of a refined cell as a list to choose from. */
export const cellParameters = (fit: LatticeFit): CellParameter[] => [
  ...fit.edges.map((e) => ({ key: e.name, label: e.name, unit: 'Å', value: e.a })),
  { key: 'volume', label: 'V', unit: 'Å³', value: fit.volume },
];

/** The best cell of a phase: corrected when that works, else as refined. */
export function bestCell(
  data: XrdData,
  phase: PhaseAssignment,
): { fit: LatticeFit; corrected: boolean } | null {
  const lattice = latticeOf(phase);
  if (!lattice) return null;
  const { outcome } = preciseLattice(data, lattice);
  if (outcome.ok) return { fit: outcome.result.fit, corrected: true };
  return lattice.outcome.ok ? { fit: lattice.outcome.fit, corrected: false } : null;
}

export interface VegardResult {
  phase: ReferencePhase;
  parameters: CellParameter[];
  parameter: CellParameter;
  corrected: boolean;
  /** Null until both end members are typed. */
  outcome: VegardOutcome | null;
}

export function vegardResult(data: XrdData, assignment: AssignmentResult): VegardResult | null {
  const settings = powderOf(data).vegard ?? {};
  const cells = assignment.phases.flatMap((p) => {
    const cell = bestCell(data, p);
    return cell ? [{ phase: p.phase, ...cell }] : [];
  });
  const chosen = cells.find((c) => c.phase.id === settings.phaseId) ?? cells[0];
  if (!chosen) return null;
  const parameters = cellParameters(chosen.fit);
  const parameter = parameters.find((p) => p.key === settings.parameter) ?? parameters[0];
  if (!parameter) return null;
  const { a, b, bowing } = settings;
  return {
    phase: chosen.phase,
    parameters,
    parameter,
    corrected: chosen.corrected,
    outcome:
      a && b
        ? vegardComposition({
            measured: parameter.value,
            a: { value: a, sigma: 0 },
            b: { value: b, sigma: 0 },
            bowing: bowing ?? 0,
          })
        : null,
  };
}

export interface FractionLine {
  /** Key of the line in the list of peaks left out. */
  key: string;
  phase: ReferencePhase;
  hkl: string;
  twoTheta: number;
  intensity: number;
  sigma: number;
  r: number;
  used: boolean;
}
export type FractionResult =
  | {
      ok: true;
      lines: FractionLine[];
      fractions: (VolumeFraction & { name: string })[];
      assumedB: string[];
    }
  | { ok: false; reason: string; lines: FractionLine[] };

/** Volume fractions from the areas of the assigned peaks; null with fewer than two phases. */
export function fractionResult(
  data: XrdData,
  patternId: string,
  assignment: AssignmentResult,
): FractionResult | null {
  if (assignment.phases.length < 2) return null;
  const without = assignment.phases.filter((p) => !p.phase.structure);
  if (without.length > 0)
    return {
      ok: false,
      lines: [],
      reason: `R is calculated from the crystal structure, and ${without.map((p) => p.phase.name).join(', ')} has none. Load a CIF file of the phase in the Material step.`,
    };
  const settings = powderOf(data).fractions ?? {};
  const lambda = lambdaOf(data);
  const dispersion =
    dispersionFor(dispersionTable as unknown as DispersionFile, data.radiation.anode) ?? {};
  const p = polarisationOf(data.rietveld.optics ?? DEFAULT_OPTICS, lambda);
  const assumedB: string[] = [];
  const lines: FractionLine[] = [];
  for (const { phase } of assignment.phases) {
    const r = rFactors(
      phase,
      lambda,
      scattering.factors as unknown as FormFactors,
      dispersion,
      // R holds the factor of an unpolarised beam (P = 0.5); this is the change by the optics.
      (theta) => polarisation(p, theta) / polarisation(0.5, theta),
    );
    if (!r) return { ok: false, lines: [], reason: `R could not be calculated for ${phase.name}.` };
    if (r.assumedB) assumedB.push(phase.name);
    for (const peak of assignment.peaks) {
      // A peak that two phases claim has no intensity of its own.
      if (peak.assignment.phaseId !== phase.id || peak.assignment.competing.length > 0) continue;
      const names = new Set(peak.assignment.candidates.flatMap((c) => c.hkl.map(String)));
      const total = r.lines
        .filter((l) => l.hkl.some((h) => names.has(String(h))))
        .reduce((s, l) => s + l.r, 0);
      if (!(total > 0) || !(peak.peak.area > 0)) continue;
      const key = `${patternId}|${phase.id}|${peak.hklText}`;
      lines.push({
        key,
        phase,
        hkl: peak.hklText,
        twoTheta: peak.peak.twoTheta,
        intensity: peak.peak.area,
        sigma: peak.peak.areaSigma,
        r: total,
        used: !settings.excluded?.includes(key),
      });
    }
  }
  const outcome = volumeFractions(
    assignment.phases.map(({ phase }) => ({
      id: phase.id,
      lines: lines.filter((l) => l.used && l.phase.id === phase.id),
    })),
    (settings.undetected ?? 0) / 100,
  );
  if (!outcome.ok) return { ...outcome, lines };
  return {
    ok: true,
    lines,
    assumedB,
    fractions: outcome.fractions.map((f) => ({
      ...f,
      name: assignment.phases.find((q) => q.phase.id === f.id)?.phase.name ?? f.id,
    })),
  };
}

export interface WarrenResult {
  phase: ReferencePhase;
  /** "(111), (222)" or "all peaks". */
  label: string;
  outcome: WarrenAverbachOutcome;
}

/** Peaks of one phase that are a single reflection, with the instrument width beside them. */
function orderPeaks(data: XrdData, assignment: AssignmentResult, phase: ReferencePhase) {
  const instrument = instrumentModel(data.instrument);
  if (!('model' in instrument)) return null;
  const { curve, instrumentEta } = instrument.model;
  return assignment.peaks.flatMap((p): OrderPeak[] => {
    const { candidates, competing, phaseId } = p.assignment;
    const hkl = candidates[0]?.hkl[0];
    if (phaseId !== phase.id || competing.length > 0 || candidates.length !== 1 || !hkl) return [];
    if ((candidates[0]?.hkl.length ?? 0) !== 1) return [];
    const own = instrumentWidth(curve, p.peak.twoTheta);
    return [
      {
        hkl,
        twoTheta: p.peak.twoTheta,
        fwhm: p.peak.fwhm,
        fwhmSigma: p.peak.fwhmSigma,
        eta: p.peak.eta,
        etaSigma: p.peak.etaSigma,
        instrument: own.fwhm,
        instrumentSigma: own.sigma,
        instrumentEta: instrumentEta(p.peak.twoTheta),
      },
    ];
  });
}

/**
 * Warren–Averbach for every direction with two or more orders, then for all peaks together. A
 * string when the instrument is not known: without its width the coefficients mean nothing.
 */
export function warrenResults(
  data: XrdData,
  assignment: AssignmentResult,
): WarrenResult[] | string {
  const lambda = lambdaOf(data);
  const out: WarrenResult[] = [];
  for (const { phase } of assignment.phases) {
    const peaks = orderPeaks(data, assignment, phase);
    if (!peaks)
      return 'Warren–Averbach needs the width of the instrument. Set it in the Instrument step.';
    const families: OrderPeak[][] = [];
    for (const p of peaks) {
      const family = families.find((f) => sameDirection((f[0] as OrderPeak).hkl, p.hkl));
      if (family) family.push(p);
      else families.push([p]);
    }
    for (const family of families.filter((f) => f.length > 1))
      out.push({
        phase,
        label: family.map((f) => formatHkl([[...f.hkl]])).join(', '),
        outcome: warrenAverbach(family, lambda),
      });
    if (peaks.length > 2)
      out.push({ phase, label: 'all peaks', outcome: warrenAverbach(peaks, lambda) });
  }
  return out;
}

/** fcc metal: space group Fm3̄m with four atoms per cell (copper type, also random alloys). */
export function isFccMetal(phase: ReferencePhase): boolean {
  const atoms = Object.values(phase.cellContents ?? {}).reduce((s, n) => s + n, 0);
  return phase.spaceGroup.number === 225 && Math.abs(atoms - 4) < 0.01;
}

export type FaultResult = { phase: ReferencePhase } & (
  | { ok: true; result: StackingFaults; twins: { compound: Estimate; beta: Estimate } | null }
  | { ok: false; reason: string }
);

/** Stacking fault probability of every fcc metal among the chosen phases. */
export function faultResults(data: XrdData, assignment: AssignmentResult): FaultResult[] {
  const lambda = lambdaOf(data);
  return assignment.phases
    .filter((p) => isFccMetal(p.phase))
    .map((p) => {
      const outcome = stackingFaults(latticeOf(p)?.peaks ?? [], lambda);
      if (!outcome.ok) return { phase: p.phase, ...outcome };
      const { result } = outcome;
      const peaks = orderPeaks(data, assignment, p.phase) ?? [];
      const size = (n: number) => {
        const orders = peaks.filter((q) => sameDirection(q.hkl, n === 3 ? [1, 1, 1] : [1, 0, 0]));
        const wa = warrenAverbach(orders, lambda);
        return wa.ok && Number.isFinite(wa.result.areaSize.sigma) ? wa.result.areaSize : null;
      };
      const [along111, along100] = [size(3), size(4)];
      const a = result.fit.edges[0]?.a.value;
      return {
        phase: p.phase,
        ok: true,
        result,
        twins: along111 && along100 && a ? twinFaults(along111, along100, a, result.alpha) : null,
      };
    });
}

export interface ExpansionSeries {
  phase: string;
  parameters: { key: string; label: string; unit: string }[];
  parameter: { key: string; label: string; unit: string };
  points: (ExpansionPoint & { id: string; name: string })[];
  order: 1 | 2 | 3;
  reference: number;
  outcome: ExpansionOutcome;
  /** The straight-line and curved fits differ significantly (T² term above 3 σ). */
  curved: boolean;
}

/** Cell parameter of the first chosen phase against the series value, and its polynomial. */
export function expansionSeries(
  data: XrdData,
  phases: readonly ReferencePhase[],
): ExpansionSeries | null {
  const settings = powderOf(data).expansion ?? {};
  const series = data.rietveld.series ?? DEFAULT_SERIES;
  const rows: {
    id: string;
    name: string;
    t: number;
    phase: string;
    cell: (Omit<CellParameter, 'value'> & { value: Estimate })[];
  }[] = [];
  if (settings.source === 'rietveld') {
    for (const p of series.result?.points ?? []) {
      const phase = p.phases[0];
      if (!phase || p.error) continue;
      rows.push({
        id: p.id,
        name: p.name,
        t: p.value,
        phase: phase.name,
        cell: rietveldCell(phase),
      });
    }
  } else {
    for (const pattern of data.patterns) {
      const t = seriesValue(series, data, pattern.id);
      const first = assignmentFor(data, pattern.id, phases, false)?.phases[0];
      const cell = first && bestCell(data, first);
      if (t === null || !cell || series.excluded.includes(pattern.id)) continue;
      rows.push({
        id: pattern.id,
        name: pattern.name,
        t,
        phase: first.phase.name,
        cell: cellParameters(cell.fit),
      });
    }
  }
  const parameters = rows[0]?.cell ?? [];
  const parameter = parameters.find((p) => p.key === settings.parameter) ?? parameters[0];
  if (!parameter) return null;
  const points = rows
    .flatMap((r) => {
      const v = r.cell.find((c) => c.key === parameter.key)?.value;
      return v ? [{ id: r.id, name: r.name, t: r.t, ...v }] : [];
    })
    .sort((p, q) => p.t - q.t);
  const order = settings.order ?? 1;
  const reference = settings.reference ?? points[0]?.t ?? 0;
  // Patterns without a number in their name are only counted, which is no temperature.
  const counted =
    settings.source !== 'rietveld' &&
    points.some((p) => series.values[p.id] === undefined && valueFromName(p.name) === null);
  const quadratic = thermalExpansion(points, 2, reference);
  const c2 = quadratic.ok ? quadratic.fit.coefficients[2] : undefined;
  return {
    phase: rows[0]?.phase ?? '',
    parameters,
    parameter,
    points,
    order,
    reference,
    outcome: counted
      ? {
          ok: false,
          reason:
            'type the temperature of every pattern. Some file names hold no number, so those patterns are only counted 1, 2, 3.',
        }
      : thermalExpansion(points, order, reference),
    curved: !counted && order === 1 && !!c2 && c2.sigma > 0 && Math.abs(c2.value) > 3 * c2.sigma,
  };
}

type SeriesPhase = NonNullable<
  NonNullable<XrdData['rietveld']['series']>['result']
>['points'][number]['phases'][number];

function rietveldCell(phase: SeriesPhase): CellParameter[] {
  const seen: number[] = [];
  const edges = (['a', 'b', 'c'] as const).flatMap((key) => {
    const { value, esd } = phase.cell[key];
    if (seen.includes(value)) return [];
    seen.push(value);
    return [{ key, label: key, unit: 'Å', value: { value, sigma: esd } }];
  });
  return [
    ...edges,
    {
      key: 'volume',
      label: 'V',
      unit: 'Å³',
      value: { value: phase.volume.value, sigma: phase.volume.esd },
    },
  ];
}

interface Row {
  result: string;
  quantity: string;
  value: number;
  sigma: number | string;
  unit: string;
  note: string;
}

/** The reported results of one pattern as rows of one table; empty when none is reported. */
function powderRows(data: XrdData, patternId: string, assignment: AssignmentResult): Row[] {
  const rows: Row[] = [];
  const add = (result: string, quantity: string, e: Estimate, unit: string, note = '') =>
    rows.push({
      result,
      quantity,
      value: e.value,
      sigma: Number.isFinite(e.sigma) ? e.sigma : '',
      unit,
      note,
    });
  if (isReported(data, 'lattice'))
    for (const p of assignment.phases) {
      const lattice = latticeOf(p);
      const precise = lattice && preciseLattice(data, lattice);
      if (!precise?.outcome.ok) continue;
      const { fit, drift } = precise.outcome.result;
      const note = `${EXTRAPOLATION_NAMES[precise.kind]}, ${fit.n} peaks, RMS ${fit.rms.toFixed(4)}° 2θ`;
      for (const c of cellParameters(fit))
        add('Precise lattice parameter', `${p.phase.name} ${c.label}`, c.value, c.unit, note);
      if (fit.beta) add('Precise lattice parameter', `${p.phase.name} β`, fit.beta, '°', note);
      add('Precise lattice parameter', `${p.phase.name} drift constant K`, drift, '', note);
    }
  if (isReported(data, 'vegard')) {
    const v = vegardResult(data, assignment);
    const s = powderOf(data).vegard ?? {};
    if (v?.outcome?.ok)
      add(
        "Vegard's law",
        `${v.phase.name}: fraction x of ${s.nameB || 'end member B'}`,
        v.outcome.x,
        '',
        `${v.parameter.label} = ${v.parameter.value.value} ${v.parameter.unit}; end members ${s.a} and ${s.b}; bowing ${s.bowing ?? 0}`,
      );
  }
  if (isReported(data, 'fractions')) {
    const f = fractionResult(data, patternId, assignment);
    if (f?.ok)
      for (const v of f.fractions)
        add(
          'Direct comparison',
          `Volume fraction of ${v.name}`,
          { value: 100 * v.fraction, sigma: 100 * v.sigma },
          '%',
          `${v.lines} peaks; undetected phases ${powderOf(data).fractions?.undetected ?? 0} %`,
        );
  }
  if (isReported(data, 'warren-averbach')) {
    const w = warrenResults(data, assignment);
    if (typeof w !== 'string')
      for (const { phase, label, outcome } of w) {
        if (!outcome.ok) continue;
        const name = `${phase.name} ${label}`;
        const note = outcome.result.notes.join(' ');
        add('Warren–Averbach', `${name}: D area`, outcome.result.areaSize, 'nm', note);
        add('Warren–Averbach', `${name}: D volume`, outcome.result.volumeSize, 'nm', note);
        if (outcome.result.strain)
          add('Warren–Averbach', `${name}: RMS strain`, outcome.result.strain, '', note);
      }
  }
  if (isReported(data, 'faults'))
    for (const f of faultResults(data, assignment)) {
      if (!f.ok) continue;
      const note = f.result.notes.join(' ');
      add('Stacking faults', `${f.phase.name}: α`, f.result.alpha, '', note);
      if (f.twins) add('Stacking faults', `${f.phase.name}: twin β`, f.twins.beta, '', note);
    }
  return rows;
}

const ROW_COLUMNS = [
  { header: 'Result', value: (r: Row) => r.result },
  { header: 'Quantity', value: (r: Row) => r.quantity },
  { header: 'Value', value: (r: Row) => r.value },
  { header: 'σ', value: (r: Row) => r.sigma },
  { header: 'Unit', value: (r: Row) => r.unit },
  { header: 'Note', value: (r: Row) => r.note },
];

/** The reported extra results of one pattern as a table, or none. */
export function powderTables(
  data: XrdData,
  pattern: { id: string; name: string },
  assignment: AssignmentResult,
): CsvTable[] {
  const rows = powderRows(data, pattern.id, assignment);
  return rows.length === 0
    ? []
    : [
        makeTable(
          `${pattern.name}-extra-results`,
          `Extra results, ${pattern.name}. ${data.radiation.anode} Kα1, λ = ${lambdaOf(data)} Å. σ is one standard uncertainty; empty when unknown.`,
          rows,
          ROW_COLUMNS,
        ),
      ];
}

/** Cell parameter against temperature with its fit, as a table. */
export function expansionTable(data: XrdData, s: ExpansionSeries): CsvTable {
  const label = (data.rietveld.series ?? DEFAULT_SERIES).label || 'Series value';
  const { outcome } = s;
  const fit = outcome.ok ? outcome.fit : null;
  return makeTable(
    'thermal-expansion',
    `${s.phase}: ${s.parameter.label} (${s.parameter.unit}) against ${label}. ${
      fit
        ? `Weighted polynomial of order ${fit.order}; expansion coefficient at ${fit.reference}: ${fit.alpha.value} ± ${fit.alpha.sigma} per degree; mean over ${fit.range.join(' to ')}: ${fit.mean.value} ± ${fit.mean.sigma} per degree.`
        : ''
    }`,
    s.points,
    [
      { header: 'Pattern', value: (p) => p.name },
      { header: label, value: (p) => p.t },
      { header: `${s.parameter.label} (${s.parameter.unit})`, value: (p) => p.value },
      { header: 'σ', value: (p) => p.sigma },
      ...(fit ? [{ header: 'Fitted', value: (p: ExpansionPoint) => fit.at(p.t) }] : []),
    ],
  );
}

/** "(1.05 ± 0.02) × 10⁻⁵" for an expansion coefficient. */
export function perDegree(e: Estimate): string {
  return `(${formatWithSigma(e.value * 1e6, e.sigma * 1e6)}) × 10⁻⁶`;
}

/** Methods sentences with citations for the reported results that the data gave. */
export function powderMethodsFor(data: XrdData, library: readonly ReferencePhase[]): string {
  const report = powderOf(data).report ?? [];
  if (report.length === 0) return '';
  const out: string[] = [];
  const assigned = data.patterns.flatMap((p) => {
    const assignment = assignmentFor(data, p.id, library, false);
    return assignment ? [{ id: p.id, assignment }] : [];
  });
  const kind = powderOf(data).extrapolation ?? 'nelson-riley';
  if (
    isReported(data, 'lattice') &&
    assigned.some(({ assignment }) =>
      assignment.phases.some((p) => {
        const l = latticeOf(p);
        return l && preciseLattice(data, l).outcome.ok;
      }),
    )
  )
    out.push(
      `Lattice parameters were refined by weighted least squares from the indexed peak positions together with one drift constant (M. U. Cohen, Rev. Sci. Instrum. 6 (1935) 68), with the ${
        {
          'nelson-riley':
            'extrapolation function ½(cos²θ/sin θ + cos²θ/θ) (J. B. Nelson and D. P. Riley, Proc. Phys. Soc. 57 (1945) 160)',
          'bradley-jay':
            'extrapolation function cos²θ (A. J. Bradley and A. H. Jay, Proc. Phys. Soc. 44 (1932) 563)',
          displacement: 'function cos²θ/sin θ of a displaced flat sample',
          zero: 'function cot θ of a constant zero error in 2θ',
        }[kind]
      }.`,
    );
  if (
    isReported(data, 'vegard') &&
    assigned.some(({ assignment }) => vegardResult(data, assignment)?.outcome?.ok)
  ) {
    const s = powderOf(data).vegard ?? {};
    out.push(
      `The composition was calculated from the lattice parameter with Vegard's law (L. Vegard, Z. Phys. 5 (1921) 17) between ${s.nameA || 'end member A'} (${s.a}) and ${s.nameB || 'end member B'} (${s.b})${s.bowing ? ` with a bowing parameter of ${s.bowing}` : ', assuming no bowing'}.`,
    );
  }
  if (
    isReported(data, 'fractions') &&
    assigned.some(({ id, assignment }) => fractionResult(data, id, assignment)?.ok)
  )
    out.push(
      `Volume fractions were obtained by direct comparison of integrated intensities (ASTM E975), with theoretical intensities calculated from the crystal structures for the wavelength used; ${powderOf(data).fractions?.undetected ?? 0} % by volume was taken for phases without measured peaks.`,
    );
  if (
    isReported(data, 'warren-averbach') &&
    assigned.some(({ assignment }) => {
      const w = warrenResults(data, assignment);
      return typeof w !== 'string' && w.some((r) => r.outcome.ok);
    })
  )
    out.push(
      'Area-weighted and volume-weighted crystallite sizes and the root-mean-square strain were calculated by the Warren–Averbach method (B. E. Warren and B. L. Averbach, J. Appl. Phys. 21 (1950) 595) in its double-Voigt form (D. Balzar and H. Ledbetter, J. Appl. Cryst. 26 (1993) 97), from the fitted peak widths and shapes after correction for the instrument.',
    );
  if (
    isReported(data, 'faults') &&
    assigned.some(({ assignment }) => faultResults(data, assignment).some((f) => f.ok))
  )
    out.push(
      'The stacking fault probability was obtained from the shifts of the 111, 200, 222 and 400 peaks with the theory of B. E. Warren (X-ray Diffraction, Addison-Wesley, 1969), refined together with the lattice parameter and the sample displacement.',
    );
  const expansion = isReported(data, 'expansion') ? expansionSeries(data, library) : null;
  if (expansion?.outcome.ok) {
    const { fit } = expansion.outcome;
    const unit = labelUnit((data.rietveld.series ?? DEFAULT_SERIES).label);
    out.push(
      `The thermal expansion coefficient of ${expansion.phase} was obtained from a weighted ${{ 1: 'linear', 2: 'quadratic', 3: 'cubic' }[fit.order]} fit of ${expansion.parameter.label} against ${(data.rietveld.series ?? DEFAULT_SERIES).label}, ${perDegree(fit.alpha)} per degree at ${fit.reference}${unit && ` ${unit}`}.`,
    );
  }
  return out.join(' ');
}
