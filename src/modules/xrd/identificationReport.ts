import type { Identification } from '../../core/xrd/reference/identification';
import { NO_FILTER, type ElementFilter, type Strength } from '../../core/xrd/reference/identify';
import { formatNumber } from '../../core/xrd/parsers/numbers';
import { makeTable, type CsvTable } from './csv';
import type { XrdData } from './data';

/** An accepted phase as saved with the analysis. */
export interface IdentifiedPhase {
  codId: number;
  name: string;
  formula: string;
  spaceGroup: string;
  fom: number;
  strength: Strength;
  found: number;
  expected: number;
  /** Zero shift, degrees 2θ, and isotropic cell strain, percent, of the joint fit. */
  shift: number;
  strain: number;
  /** Semi-quantitative weight percent with its uncertainty, and the I/Ic used; null when refused. */
  percent: number | null;
  error: number | null;
  rir: number | null;
}

/** The phase identification of one pattern: the user's accepted phases and what was found. */
export interface IdentificationRecord {
  /** COD IDs, in the order accepted. */
  accepted: number[];
  phases: IdentifiedPhase[];
  /** Why no amounts are given, or null. */
  noAmounts: string | null;
  /** Peaks no accepted phase explains, degrees 2θ. */
  open: number[];
  anode: string;
  searched: number;
}

export interface IdentificationSettings {
  filter: ElementFilter;
  maxShiftDeg: number;
  maxStrainPercent: number;
  /** Position tolerance, degrees 2θ; null takes it from the peak width. */
  toleranceDeg: number | null;
}

export const DEFAULT_IDENTIFICATION: IdentificationSettings = {
  filter: NO_FILTER,
  maxShiftDeg: 0.3,
  maxStrainPercent: 0.6,
  toleranceDeg: null,
};

/** What is saved of a finished search. */
export function identificationRecord(result: Identification, anode: string): IdentificationRecord {
  const { amounts } = result;
  return {
    accepted: result.accepted.map((p) => p.phase.codId),
    phases: result.accepted.map((p) => {
      const amount = amounts.ok
        ? amounts.amounts.find((a) => a.codId === p.phase.codId)
        : undefined;
      return {
        codId: p.phase.codId,
        name: p.phase.name,
        formula: p.phase.formula,
        spaceGroup: p.phase.spaceGroup.hm,
        fom: p.fom,
        strength: p.strength,
        found: p.found,
        expected: p.expected,
        shift: p.shift,
        strain: p.strain,
        percent: amount?.percent ?? null,
        error: amount?.error ?? null,
        rir: amount?.rir ?? null,
      };
    }),
    noAmounts: amounts.ok ? null : amounts.reason,
    open: result.open,
    anode,
    searched: result.searched,
  };
}

/** "42 ± 6" with the uncertainty to one figure (two when it starts with 1), or "42". */
export function percentText(percent: number, error: number | null): string {
  if (error === null) return percent.toFixed(0);
  const digits = error >= 0.95 ? 0 : 1;
  return `${percent.toFixed(digits)} ± ${Math.max(error, 0.1).toFixed(digits)}`;
}

/** The accepted phases of one pattern as a table, or null when nothing was accepted. */
export function identificationTable(
  patternName: string,
  record: IdentificationRecord | undefined,
): CsvTable | null {
  if (!record || record.phases.length === 0) return null;
  const number = (v: number | null, digits: number) => (v === null ? '' : v.toFixed(digits));
  return makeTable(
    `${patternName}-identified-phases`,
    `Phase identification, ${patternName}. Library of common phases calculated from the Crystallography Open Database; accepted by the user. ${record.anode} Kα1. Weight percent: semi-quantitative, reference intensity ratio (RIR) method with calculated I/Ic, crystalline phases listed here only; uncertainty from the scatter of the line heights.${record.noAmounts ? ` No amounts: ${record.noAmounts}` : ''}`,
    record.phases,
    [
      { header: 'Phase', value: (p) => p.name },
      { header: 'Formula', value: (p) => p.formula },
      { header: 'Space group', value: (p) => p.spaceGroup },
      { header: 'COD ID', value: (p) => String(p.codId) },
      { header: 'Figure of merit (0 to 100)', value: (p) => p.fom.toFixed(0) },
      { header: 'Lines found', value: (p) => String(p.found) },
      { header: 'Lines expected', value: (p) => String(p.expected) },
      { header: 'Zero shift (° 2θ)', value: (p) => p.shift.toFixed(3) },
      { header: 'Cell difference (%)', value: (p) => p.strain.toFixed(2) },
      { header: 'I/Ic (calculated)', value: (p) => number(p.rir, 2) },
      { header: 'Amount (wt%)', value: (p) => number(p.percent, 1) },
      { header: 'Uncertainty (wt%)', value: (p) => number(p.error, 1) },
    ],
  );
}

/** Tables of every pattern with accepted phases. */
export const identificationTables = (data: XrdData): CsvTable[] =>
  data.patterns.flatMap((p) => {
    const table = identificationTable(p.name, data.material.identified?.[p.id]);
    return table ? [table] : [];
  });

/** Methods text for the identification, or null when no phase was accepted. */
export function identificationMethodsFor(data: XrdData): string | null {
  const records = data.patterns.flatMap((p) => {
    const record = data.material.identified?.[p.id];
    return record && record.phases.length > 0 ? [{ name: p.name, record }] : [];
  });
  if (records.length === 0) return null;
  const list = records
    .map(({ name, record }) => {
      const phases = record.phases.map(
        (p) =>
          `${p.name}${p.name === p.formula ? '' : ` (${p.formula})`}, COD ${p.codId}${p.percent === null ? '' : `, ${percentText(p.percent, p.error)} wt%`}`,
      );
      return `${name}: ${phases.join('; ')}`;
    })
    .join('. ');
  const amounts = records.some(({ record }) => record.phases.some((p) => p.percent !== null))
    ? ' Semi-quantitative weight fractions of the crystalline phases were calculated by the reference intensity ratio method with calculated I/Ic values (Chung, J. Appl. Cryst. 7 (1974) 526; Hubbard and Snyder, Powder Diffr. 3 (1988) 74); the uncertainties are from the scatter of the line heights and do not include the error of I/Ic.'
    : '';
  return `Phases were identified by comparing the whole pattern with powder lines calculated for ${formatNumber(Math.max(...records.map(({ record }) => record.searched)), 0)} common phases from the Crystallography Open Database, allowing a zero shift and a small change of cell size (${list}).${amounts}`;
}
