import tables from '../../../data/uvvis/cie-1931-d65.json';
import elements from '../../../data/uvvis/electronegativity.json';
import { bandEdges, compoundElectronegativity, type BandEdges } from '../../core/uvvis/bandEdges';
import { sampleColour, type SampleColour } from '../../core/uvvis/colour';
import { toQuantity } from '../../core/uvvis/process';
import type { Spectrum } from '../../core/uvvis/types';
import { parseFormula } from '../../core/xrd/reference/search';
import { formatWithSigma } from '../../ui/format';
import type { AnalysisRecord } from '../../ui/report/record';
import { cleanAll } from './analysis';
import type { CompoundChoice, UvvisData } from './data';
import { recommendedText, type GapComparison } from './gapMethods';

/*
 * The parts of Results that follow from the band gaps and spectra: band edges, colour, and the
 * sentences and record lines about them and about the comparison of samples.
 */

export const EDGE_SOURCE =
  'M. A. Butler and D. S. Ginley, J. Electrochem. Soc. 125 (1978) 228; electronegativities of the elements from R. G. Pearson, Inorg. Chem. 27 (1988) 734.';

export const COLOUR_SOURCE =
  'CIE 1931 2 degree observer, illuminant D65, 380 to 780 nm in 5 nm steps; L*a*b* is CIE 1976 against a perfect white.';

const NO_COMPOUND: CompoundChoice = { formula: '', chiEv: null };
const NOTES: Record<string, string> = elements.notes;

export interface EdgeRow {
  spectrum: Spectrum;
  choice: CompoundChoice;
  egEv: number;
  chiEv: number | null;
  edges: BandEdges | null;
  /** Why there is no estimate, or null (also when nothing was typed yet). */
  problem: string | null;
  /** What to know about an element of the formula. */
  note: string | null;
}

/** Band edges of one sample from the formula (or X) typed for it and its band gap in use. */
export function edgeRow(data: Pick<UvvisData, 'compounds'>, c: GapComparison): EdgeRow {
  const choice = data.compounds?.[c.spectrum.id] ?? NO_COMPOUND;
  const egEv = c.used.fit?.egEv ?? NaN;
  let chiEv = choice.chiEv;
  let problem: string | null = null;
  let note: string | null = null;
  if (chiEv === null && choice.formula.trim() !== '') {
    const counts = parseFormula(
      choice.formula.replace(/[₀-₉]/g, (d) => String('₀₁₂₃₄₅₆₇₈₉'.indexOf(d))),
    );
    if (!counts) problem = 'the formula could not be read. Write it as in BiVO4 or Zn0.9Mn0.1O.';
    else {
      const x = compoundElectronegativity(counts, elements.valuesEv);
      if (x.ok) {
        chiEv = x.chiEv;
        note = Object.keys(counts).flatMap((e) => NOTES[e] ?? [])[0] ?? null;
      } else {
        problem = `the table has no electronegativity for ${x.missing.join(', ')}. Type X yourself if you have a source for it.`;
      }
    }
  }
  return {
    spectrum: c.spectrum,
    choice,
    egEv,
    chiEv,
    edges: chiEv !== null && Number.isFinite(egEv) ? bandEdges(chiEv, egEv) : null,
    problem,
    note,
  };
}

export interface ColourRow {
  spectrum: Spectrum;
  from: 'reflectance' | 'transmittance';
  colour: SampleColour | null;
}

/** The colour of every spectrum, from the cleaned reflectance, or transmittance otherwise. */
export function colourRows(data: Pick<UvvisData, 'spectra' | 'cleaning'>): ColourRow[] {
  const cleaned = cleanAll(data.spectra, data.cleaning);
  return data.spectra.map((spectrum, i) => {
    const from = spectrum.kind === 'reflectance' ? 'reflectance' : 'transmittance';
    const c = cleaned[i];
    const percent = c ? toQuantity(c.values, spectrum, from) : null;
    return {
      spectrum,
      from,
      colour: c && percent ? sampleColour(c.wavelengthNm, percent, tables) : null,
    };
  });
}

/** Sentences for the methods text about what was compared and estimated in Results. */
export function extraSentences(data: UvvisData, comparisons: readonly GapComparison[]): string[] {
  const out: string[] = [];
  if (comparisons.some((c) => c.consensus && c.consensus.methods > 1))
    out.push(
      'As a check, every band gap was also read with the other methods that suit the chosen transition (Tauc axis intercept, sub-gap baseline subtraction and crossing, Cody plot, sigmoid fit), and the spread between them is given as its method uncertainty.',
    );
  if (comparisons.some((c) => edgeRow(data, c).edges))
    out.push(
      'Band edge positions are rough estimates from the band gap and the geometric mean X of the absolute electronegativities of the atoms (Pearson 1988), E(CB) = X − 4.5 eV − Eg/2 and E(VB) = E(CB) + Eg against the normal hydrogen electrode (Butler and Ginley 1978); they were not measured.',
    );
  return out;
}

/** Record lines about the same results. */
export function extraResults(
  data: UvvisData,
  comparisons: readonly GapComparison[],
): AnalysisRecord['results'] {
  const variable = data.variable;
  const edges = comparisons.map((c) => edgeRow(data, c)).filter((r) => r.edges);
  const colours = colourRows(data).filter((r) => r.colour);
  return [
    ...(comparisons.length > 0
      ? [
          {
            title: 'Samples compared',
            lines: comparisons.map((c) => {
              const x = variable?.values[c.spectrum.id];
              return `${c.spectrum.name}${typeof x === 'number' ? ` (${variable?.name.trim() || 'variable'} = ${x})` : ''}: ${recommendedText(c)}${c.urbach ? ` Urbach energy ${formatWithSigma(c.urbach.euEv * 1000, c.urbach.euSigma * 1000)} meV.` : ' No clear Urbach tail.'}`;
            }),
          },
        ]
      : []),
    ...(edges.length > 0
      ? [
          {
            title: 'Band edges (rough estimates, not measured)',
            lines: edges.map(
              (r) =>
                `${r.spectrum.name}: X = ${r.chiEv?.toFixed(2)} eV (${r.choice.chiEv !== null ? 'typed by the user' : r.choice.formula}), E(CB) = ${r.edges?.conductionV.toFixed(2)} V, E(VB) = ${r.edges?.valenceV.toFixed(2)} V vs NHE`,
            ),
          },
        ]
      : []),
    ...(colours.length > 0
      ? [
          {
            title: 'Colour (CIE 1931 2° observer, D65)',
            lines: colours.map(
              (r) =>
                `${r.spectrum.name}: x = ${r.colour?.x.toFixed(3)}, y = ${r.colour?.y.toFixed(3)}, L*a*b* = ${r.colour?.Lab.map((v) => v.toFixed(1)).join(', ')} (from ${r.from})`,
            ),
          },
        ]
      : []),
  ];
}
