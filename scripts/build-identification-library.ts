/*
 * Builds data/reference/identification.json, the offline library for phase identification, from
 * Crystallography Open Database (COD) structures. Run on a developer machine, never in the
 * browser:
 *
 *   npm run build:identify              rebuild from the COD IDs already in the library
 *   npm run build:identify -- --select  search COD again and choose the phases afresh
 *
 * Search records and CIFs are kept in scripts/source-cache/identification/ (not committed). For
 * each phase the script takes the first suitable entry (cod-selection.ts ranks them), checks that
 * the atoms agree with the formula and that the density is possible, and, when COD has a second
 * determination, that both give the same powder pattern. Patterns come from the app's own
 * calculator (src/core/xrd/reference/powder.ts) with anomalous dispersion for each tube anode;
 * atoms without a displacement parameter get B = 0.5 Å².
 *
 * COD data are in the public domain (CC0). The library stores the COD ID of every phase; cite the
 * entry and its paper.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { cifNumber, parseCif } from '../src/core/xrd/reference/cif.ts';
import {
  RIR_ANODES,
  type IdentificationFile,
  type StoredPhase,
} from '../src/core/xrd/reference/library.ts';
import {
  cellComposition,
  crystalFromCif,
  expandAtoms,
  lorentzPolarisation,
  reciprocalMetric,
  reflections,
  xrayScattering,
  type Crystal,
  type FormFactors,
  type Reflection,
} from '../src/core/xrd/reference/powder.ts';
import { scatteringPower } from '../src/core/xrd/reference/rir.ts';
import { displayFormula, parseFormula } from '../src/core/xrd/reference/search.ts';
import { ANODES } from '../src/core/xrd/radiation.ts';
import {
  cacheDir,
  COD,
  codFormula,
  download,
  downloadRecords,
  fractions,
  readRecords,
  selectGroups,
  type CodRecord,
  type Group,
} from './cod-selection.ts';
import { EXCLUDED, MAX_PHASES } from './identification-phases.ts';

const cifDir = new URL('cif/', cacheDir);
const reference = new URL('../data/reference/', import.meta.url);
const outFile = new URL('identification.json', reference);

/** Shortest d-spacing and weakest line (percent) stored, and the most lines per phase. */
const D_MIN = 1.0;
const MIN_INTENSITY = 1;
const MAX_LINES = 30;
/** Corundum entry used for Ic. */
const CORUNDUM = 1000032;
const U_DEFAULT = 0.5 / (8 * Math.PI ** 2);
/** Two determinations of one phase must agree at least this well (cosine of √I). */
const MIN_AGREEMENT = 0.75;
/** Further determinations are tried until two agree this well. */
const GOOD_AGREEMENT = 0.93;

const read = (name: string) => JSON.parse(readFileSync(new URL(name, reference), 'utf8'));
const factors = read('scattering-factors.json').factors as FormFactors;
const dispersion = read('anomalous-dispersion.json').anodes as Record<
  string,
  { values: Record<string, [number, number]> }
>;
const weights = new Map(
  (
    JSON.parse(
      readFileSync(new URL('../data/thermal/atomic-weights.json', import.meta.url), 'utf8'),
    ).elements as { symbol: string; weight: number }[]
  ).map((e) => [e.symbol, e.weight]),
);

async function cifText(id: string): Promise<string> {
  const file = new URL(`${id}.cif`, cifDir);
  if (existsSync(file)) return readFileSync(file, 'utf8');
  mkdirSync(cifDir, { recursive: true });
  const text = await download(`${COD}/${id}.cif`);
  writeFileSync(file, text);
  return text;
}

/** Words in a CIF that mark a sample away from room temperature and pressure. */
function notAmbient(text: string): boolean {
  const body = text
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .join('\n');
  if (/\bP\s*=\s*\d+(\.\d+)?\s*(kbar|GPa)/i.test(body)) {
    const p = /\bP\s*=\s*(\d+(?:\.\d+)?)\s*(kbar|GPa)/i.exec(body);
    if (Number(p?.[1]) > 0.01) return true;
  }
  if (/\b\d+(\.\d+)?\s*GPa\b|high[- ]pressure/i.test(body)) return true;
  for (const [, value, unit] of body.matchAll(
    /\bT\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:deg\s*)?(°?\s*C|K)\b/g,
  )) {
    const kelvin = Number(value) + (unit?.includes('C') ? 273.15 : 0);
    if (kelvin < 283 || kelvin > 310) return true;
  }
  return false;
}

interface Built {
  crystal: Crystal;
  volume: number;
  density: number;
  lines: Reflection[];
}

/** Lines with d ≥ D_MIN and Σ|F|² including f′ and f″ for one anode (Friedel pairs averaged). */
function linesFor(crystal: Crystal, anode: string): Reflection[] {
  const table = dispersion[anode]?.values ?? {};
  // |Σ(f + f′ + i f″)…|² averaged over h and −h is the sum of the two separate squares.
  const real = reflections(crystal, factors, D_MIN, (element, s2) => {
    const f = factors[element];
    return f ? xrayScattering(f, s2) + (table[element]?.[0] ?? 0) : 0;
  });
  const imaginary = new Map(
    reflections(crystal, factors, D_MIN, (element) => table[element]?.[1] ?? 0).map((l) => [
      l.d.toFixed(6),
      l.mf2,
    ]),
  );
  return real.map((l) => ({ ...l, mf2: l.mf2 + (imaginary.get(l.d.toFixed(6)) ?? 0) }));
}

/** Reads and checks one entry; returns the reason when it is not usable. */
function check(
  text: string,
  counts: Record<string, number>,
  record: CodRecord | null,
): Built | string {
  if (notAmbient(text)) return 'not ambient';
  let crystal: Crystal;
  try {
    crystal = crystalFromCif(parseCif(text), factors);
  } catch (error) {
    return (error as Error).message;
  }
  for (const atom of crystal.atoms) {
    if (atom.occupancy > 1.001 || atom.occupancy <= 0) return 'impossible occupancy';
    if (atom.uAniso && atom.uAniso.slice(0, 3).some((u) => u < 0 || u > 0.4)) atom.uAniso = null;
    if (!atom.uAniso && (atom.uIso === null || atom.uIso <= 0 || atom.uIso > 0.4))
      atom.uIso = U_DEFAULT;
  }
  const g = reciprocalMetric(crystal.cell);
  const det =
    g[0] * (g[4] * g[8] - g[5] * g[7]) -
    g[1] * (g[3] * g[8] - g[5] * g[6]) +
    g[2] * (g[3] * g[7] - g[4] * g[6]);
  const volume = 1 / Math.sqrt(det);
  if (!Number.isFinite(volume)) return 'impossible cell';
  const contents = cellComposition(expandAtoms(crystal));
  // Hydrogen is often left out of a structure; every other element must be there in proportion.
  const heavy = (c: Record<string, number>) =>
    Object.entries(c).filter(([e]) => e !== 'H' || Object.keys(counts).length < 3);
  const total = heavy(contents).reduce((s, [, n]) => s + n, 0);
  const wantedTotal = heavy(counts).reduce((s, [, n]) => s + n, 0);
  for (const [e, n] of heavy(counts))
    if (Math.abs((contents[e] ?? 0) / total - n / wantedTotal) > 0.015)
      return `atoms do not add up to the formula (${e})`;
  const perAtom = volume / total;
  if (perAtom < 4.5 || perAtom > 75) return `${perAtom.toFixed(1)} Å³ per atom`;
  // Mass from the atoms, with hydrogen from the formula when the structure leaves it out.
  let mass = 0;
  for (const [e, n] of Object.entries(contents)) mass += n * (weights.get(e) ?? NaN);
  if (!contents['H'] && counts['H'])
    mass += ((counts['H'] * total) / wantedTotal) * (weights.get('H') as number);
  const density = (mass * 1.66053907) / volume;
  if (!Number.isFinite(density) || density < 0.3 || density > 24)
    return `density ${density.toFixed(1)}`;
  if (record?.vol && Math.abs(volume / Number(record.vol) - 1) > 0.02) return 'cell volume differs';
  const lines = linesFor(crystal, 'Cu');
  if (lines.length < 3) return 'too few lines';
  return { crystal, volume, density, lines };
}

const cu = ANODES.Cu.kAlpha1;
const intensity = (l: { d: number; mf2: number }, wavelength: number) =>
  wavelength / (2 * l.d) < 0.996
    ? l.mf2 * lorentzPolarisation(Math.asin(wavelength / (2 * l.d)))
    : 0;

/** Cosine of √I of two line lists, matching d within 0.6 %. */
function agreement(a: readonly Reflection[], b: readonly Reflection[]): number {
  const strong = (list: readonly Reflection[]) => {
    const all = list.map((l) => ({ d: l.d, i: intensity(l, cu) }));
    const max = all.reduce((m, l) => Math.max(m, l.i), 0);
    return all.filter((l) => l.i > 0.03 * max);
  };
  const p = strong(a);
  const q = strong(b);
  let cross = 0;
  const near = (x: number, y: number) => Math.abs(x / y - 1) < 0.006;
  const used = new Set<number>();
  for (const l of p) {
    const group = p.filter((m) => near(m.d, l.d)).reduce((s, m) => s + m.i, 0);
    const other = q.filter((m) => near(m.d, l.d)).reduce((s, m) => s + m.i, 0);
    cross += (l.i / group) * Math.sqrt(group * other);
    used.add(l.d);
  }
  const sum = (list: { i: number }[]) => list.reduce((s, l) => s + l.i, 0);
  return cross / Math.sqrt(sum(p) * sum(q));
}

const round = (v: number, digits: number) => Number(v.toFixed(digits));

let corundum: Record<string, number> = {};
const powers = (b: Built) =>
  Object.fromEntries(
    RIR_ANODES.map((anode) => [
      anode,
      scatteringPower(linesFor(b.crystal, anode), b.volume, b.density, ANODES[anode].kAlpha1),
    ]),
  );

function store(id: string, group: Group, text: string, b: Built): StoredPhase {
  const block = parseCif(text);
  const max = b.lines.reduce((m, l) => Math.max(m, intensity(l, cu)), 0);
  const kept = b.lines
    .map((l) => ({ l, i: (1000 * intensity(l, cu)) / max }))
    .filter((r) => r.i >= 10 * MIN_INTENSITY)
    .sort((p, q) => q.i - p.i)
    .slice(0, MAX_LINES)
    .sort((p, q) => q.l.d - p.l.d);
  const cell = b.crystal.cell;
  const power = powers(b);
  const hm = (
    block.items.get('_space_group_name_h-m_alt') ??
    block.items.get('_symmetry_space_group_name_h-m') ??
    ''
  ).replace(/\s*:.*$/, '');
  return [
    Number(id),
    group.name,
    group.formula ?? displayFormula(tidy(group.counts)),
    hm,
    cifNumber(
      block.items.get('_space_group_it_number') ?? block.items.get('_symmetry_int_tables_number'),
    ) ?? 0,
    [
      round(cell.a, 4),
      round(cell.b, 4),
      round(cell.c, 4),
      round(cell.alpha, 3),
      round(cell.beta, 3),
      round(cell.gamma, 3),
    ],
    group.publications,
    RIR_ANODES.map((a) => Number(((power[a] as number) / (corundum[a] as number)).toPrecision(3))),
    kept.flatMap((r) => [...(r.l.hkl[0] as [number, number, number]), Math.round(r.i)]),
  ];
}

/** Counts divided so that whole formulas stay whole and the others have at most 2 decimals. */
function tidy(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counts).flatMap(([e, n]) => {
      const whole = Math.round(n);
      const v = whole > 0 && Math.abs(n - whole) < 0.011 ? whole : round(n, 2);
      return v > 0 ? [[e, v]] : [];
    }),
  );
}

interface Passed {
  id: string;
  text: string;
  built: Built;
}

/** 0 to 2: measured displacement parameters, and a cell with standard uncertainties. */
const documented = (text: string) =>
  Number(/_atom_site_(?:aniso_)?[ub]_?(?:iso|11)/i.test(text) && !/\s0\.0\s*$/m.test(text)) +
  Number(/_cell_length_a\s+[\d.]+\(\d+\)/i.test(text));

async function main() {
  const ic = check(await cifText(String(CORUNDUM)), { Al: 2, O: 3 }, null);
  if (typeof ic === 'string') throw new Error(`corundum: ${ic}`);
  corundum = powers(ic);

  let groups: Group[];
  if (process.argv.includes('--select')) {
    await downloadRecords();
    groups = selectGroups(readRecords()).groups;
  } else {
    const old = JSON.parse(readFileSync(outFile, 'utf8')) as IdentificationFile;
    groups = old.phases.map(([id, name, formula, , spaceGroup, , publications]) => ({
      name,
      counts: parseFormula(formula) as Record<string, number>,
      formula,
      pinned: true,
      spaceGroup,
      publications,
      records: [{ file: String(id), vol: '', calcformula: '', formula: '' } as CodRecord],
    }));
  }

  const phases: StoredPhase[] = [];
  const second: Record<string, string> = {};
  const problems: string[] = [];
  let next = 0;
  let done = 0;
  const work = async () => {
    while (next < groups.length && phases.length < MAX_PHASES) {
      const group = groups[next++] as Group;
      const passed: Passed[] = [];
      const reasons: string[] = [];
      let pair: [Passed, Passed, number] | null = null;
      // Entries away from room conditions do not count as tries.
      let tries = 0;
      let seen = 0;
      for (const record of group.records) {
        if ((pair && pair[2] >= GOOD_AGREEMENT) || tries >= 5 || seen++ >= 25) break;
        if (EXCLUDED.has(Number(record.file))) continue;
        const text = await cifText(record.file);
        const counts = codFormula(record.calcformula || record.formula) ?? group.counts;
        if (fractions(counts) !== fractions(group.counts) && passed.length > 0) continue;
        const built = check(text, counts, record);
        if (built !== 'not ambient') tries++;
        if (typeof built === 'string') reasons.push(`${record.file} ${built}`);
        else {
          const next: Passed = { id: record.file, text, built };
          for (const before of passed) {
            const same = agreement(before.built.lines, next.built.lines);
            if (!pair || same > pair[2]) pair = [before, next, same];
          }
          passed.push(next);
        }
      }
      // Of the two that agree best, the better documented one is stored.
      const [first, other] = group.pinned
        ? passed.slice(0, 1)
        : pair
          ? [pair[0], pair[1]].sort((a, b) => documented(b.text) - documented(a.text))
          : passed;
      const label = `${group.name || displayFormula(tidy(group.counts))} (${group.spaceGroup})`;
      if (++done % 100 === 0) console.log(`${done} of ${groups.length}, ${phases.length} kept`);
      if (!first) {
        problems.push(`${label}: ${reasons.join('; ')}`);
        continue;
      }
      if (other && pair) {
        const same = pair[2];
        if (same < MIN_AGREEMENT) {
          problems.push(`${label}: ${first.id} and ${other.id} disagree (${same.toFixed(2)})`);
          continue;
        }
        second[first.id] = other.id;
      }
      phases.push(store(first.id, group, first.text, first.built));
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));

  phases.sort((a, b) => a[0] - b[0]);
  const file: IdentificationFile = {
    source:
      'Crystallography Open Database (www.crystallography.net/cod), structures calculated by scripts/build-identification-library.ts',
    licence: 'Public domain (CC0)',
    built: new Date().toISOString().slice(0, 10),
    wavelength: cu,
    dMin: D_MIN,
    phases,
  };
  const text = `${JSON.stringify({ ...file, phases: [] }).slice(0, -2)}\n${phases.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`;
  writeFileSync(outFile, text);
  // The other determinations are the validation set, and are not in the library.
  writeFileSync(new URL('second.json', cacheDir), JSON.stringify(second));
  writeFileSync(new URL('problems.txt', cacheDir), problems.join('\n'));
  console.log(
    `${phases.length} phases, ${(text.length / 1e6).toFixed(2)} MB, ${(gzipSync(text).length / 1024).toFixed(0)} KB gzipped, ${problems.length} left out`,
  );
}

await main();
