/*
 * The identification library (data/reference/identification.json): the strongest powder lines of
 * common phases, calculated from Crystallography Open Database structures by
 * scripts/build-identification-library.ts. Loaded only when a phase identification is run.
 *
 * Stored intensities I are for Cu Kα1. For another wavelength λ they are rescaled with the
 * Lorentz-polarisation factor, I(λ) ∝ I(Cu) · LP(θ_λ) / LP(θ_Cu) (see powder.ts), which leaves out
 * the small change of the scattering factors near an absorption edge.
 */
import { dSpacing, lorentzPolarisation, reciprocalMetric, type Cell } from './powder.ts';
import { crystalSystemOf } from './fromCif.ts';
import { parseFormula } from './search.ts';
import type { ReferencePhase } from './types.ts';

/** Anodes for which I/Ic is stored, in the order of the stored values. */
export const RIR_ANODES = ['Cu', 'Co', 'Cr', 'Fe', 'Mo', 'Ag'] as const;

/** One phase as stored: COD ID, name, formula, space group (symbol, number), cell (Å, °), number of
 * publications in COD, I/Ic per anode (empty when it cannot be calculated), and h, k, l, I (per mille
 * of the strongest line) of each line in turn. */
export type StoredPhase = [
  number,
  string,
  string,
  string,
  number,
  [number, number, number, number, number, number],
  number,
  number[],
  number[],
];

export interface IdentificationFile {
  source: string;
  licence: string;
  built: string;
  /** Wavelength (Å) of the stored intensities. */
  wavelength: number;
  /** Shortest d-spacing stored, Å. */
  dMin: number;
  phases: StoredPhase[];
}

export interface LibraryLine {
  /** d-spacing, Å. */
  d: number;
  hkl: [number, number, number];
  /** Relative intensity for Cu Kα1, strongest = 100. */
  i: number;
}

export interface LibraryPhase {
  codId: number;
  name: string;
  formula: string;
  elements: string[];
  spaceGroup: { hm: string; number: number };
  cell: Cell;
  /** Separate publications of this phase among the COD entries searched: how common it is. */
  publications: number;
  /** I/Ic (reference intensity ratio to corundum, 1:1 by weight) per anode, or null. */
  rir: Partial<Record<string, number>> | null;
  lines: LibraryLine[];
}

/** The stored phases with their d-spacings worked out from the cell. */
export function decodeLibrary(file: IdentificationFile): LibraryPhase[] {
  return file.phases.map(([codId, name, formula, hm, number, c, publications, rir, flat]) => {
    const cell = { a: c[0], b: c[1], c: c[2], alpha: c[3], beta: c[4], gamma: c[5] };
    const metric = reciprocalMetric(cell);
    const lines: LibraryLine[] = [];
    for (let k = 0; k + 3 < flat.length; k += 4) {
      const [h, kk, l, i] = flat.slice(k, k + 4) as [number, number, number, number];
      lines.push({ d: dSpacing(metric, h, kk, l), hkl: [h, kk, l], i: i / 10 });
    }
    return {
      codId,
      name: name || formula,
      formula,
      elements: Object.keys(parseFormula(formula) ?? {}).sort(),
      spaceGroup: { hm, number },
      cell,
      publications,
      rir:
        rir.length === RIR_ANODES.length
          ? Object.fromEntries(RIR_ANODES.map((anode, k) => [anode, rir[k] as number]))
          : null,
      lines,
    };
  });
}

export interface LineAt {
  /** Degrees 2θ. */
  twoTheta: number;
  /** Relative intensity at this wavelength, strongest line of the phase = 100. */
  intensity: number;
  line: LibraryLine;
}

/** Positions and relative intensities of a library phase's lines at the wavelength λ (Å). */
export function linesAt(
  lines: readonly LibraryLine[],
  wavelength: number,
  storedWavelength: number,
): LineAt[] {
  const out: LineAt[] = [];
  for (const line of lines) {
    const s = wavelength / (2 * line.d);
    if (s >= 0.996) continue;
    const theta = Math.asin(s);
    const stored = Math.asin(Math.min(storedWavelength / (2 * line.d), 0.999));
    const factor =
      wavelength === storedWavelength
        ? 1
        : lorentzPolarisation(theta) / lorentzPolarisation(stored);
    out.push({ twoTheta: (theta * 360) / Math.PI, intensity: line.i * factor, line });
  }
  const max = out.reduce((m, l) => Math.max(m, l.intensity), 0);
  return out
    .map((l) => ({ ...l, intensity: (100 * l.intensity) / max }))
    .sort((a, b) => a.twoTheta - b.twoTheta);
}

/** The id a COD structure gets among the user's phases, the same whether downloaded or not. */
export const codPhaseId = (codId: number) => `cod-${codId}`;

/**
 * A library phase as a reference phase to compare and fit, for use without a connection: it has
 * the cell and the strongest lines but no atoms, so it can be drawn and matched, not refined.
 */
export function referenceFromLibrary(
  phase: LibraryPhase,
  storedWavelength: number,
): ReferencePhase {
  return {
    id: codPhaseId(phase.codId),
    name: phase.name,
    formula: phase.formula,
    codId: phase.codId,
    origin: {
      kind: 'cif',
      fileName: 'identification library',
      database: `COD ${phase.codId}`,
      notes: [
        {
          level: 'warning',
          text: 'Only the strongest lines are known, from the identification library. The atoms are missing, so Rietveld refinement of this phase needs the full structure from COD.',
        },
      ],
    },
    spaceGroup: phase.spaceGroup,
    crystalSystem: crystalSystemOf(phase.spaceGroup.number),
    cell: phase.cell,
    citation: { journal: '', volume: '', page: '', year: '', doi: null },
    peaks: [...phase.lines]
      .sort((a, b) => b.d - a.d)
      .map((l) => {
        const theta = Math.asin(Math.min(storedWavelength / (2 * l.d), 0.999));
        return {
          d: Number(l.d.toFixed(5)),
          m: 1,
          mf2: Number(((1000 * l.i) / lorentzPolarisation(theta)).toPrecision(5)),
          i: l.i,
          hkl: [l.hkl],
        };
      }),
  };
}
