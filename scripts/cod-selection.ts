/*
 * Chooses which Crystallography Open Database (COD) entries go into the phase identification
 * library (build-identification-library.ts), from COD's own search records.
 *
 * Entries that describe the same phase are grouped: the same composition, or the same mineral
 * name, in the same space group with the same volume per atom within 3 %. The number of separate
 * publications in a group is used as a measure of how common a phase is. A group is kept when
 * identification-phases.ts lists its formula, when it is a mineral published at least twice, or when
 * it was published at least three times.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { parseFormula } from '../src/core/xrd/reference/search.ts';
import { FORMULAS, NAMES, PINNED } from './identification-phases.ts';

/** The COD mirror of the University of Granada, which answers much faster than the main site. */
export const COD = 'https://qiserver.ugr.es/cod';
export const cacheDir = new URL('source-cache/identification/', import.meta.url);
const metaDir = new URL('meta/', cacheDir);

/** The columns of a COD search record used here. */
export interface CodRecord {
  file: string;
  vol: string;
  celltemp: string;
  diffrtemp: string;
  cellpressure: string;
  diffrpressure: string;
  thermalhist: string;
  pressurehist: string;
  sg: string;
  sgNumber: string;
  commonname: string;
  chemname: string;
  mineral: string;
  formula: string;
  calcformula: string;
  cellformula: string;
  title: string;
  journal: string;
  year: string;
  firstpage: string;
  method: string;
  Rall: string;
  Robs: string;
  Rref: string;
  status: string;
  flags: string;
  onhold: string;
}

export interface Group {
  /** Mineral or common name, or '' when COD gives none. */
  name: string;
  /** Element counts of one formula unit as COD writes it. */
  counts: Record<string, number>;
  /** The formula as identification-phases.ts writes it, or null when it is not listed there. */
  formula: string | null;
  spaceGroup: number;
  /** Kept even when another entry disagrees with the first. */
  pinned: boolean;
  /** Number of separate publications. */
  publications: number;
  /** Entries, best first. */
  records: CodRecord[];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Downloads a page of COD, one request at a time, with growing pauses after a failure. */
export async function download(url: string, attempts = 14): Promise<string> {
  let last: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'reference-library-builder/1.0' },
        signal: AbortSignal.timeout(300_000),
      });
      if (response.ok) return await response.text();
      last = new Error(`${url} answered ${response.status}`);
      if (response.status === 404) break;
    } catch (error) {
      last = error;
    }
    await sleep(1000 * Math.min(attempt + 1, 6));
  }
  throw last;
}

/** Cell volumes (Å³) at which each search is split, to keep the answers small. */
const SLICES = [
  0, 60, 100, 150, 200, 250, 300, 350, 400, 460, 530, 600, 680, 770, 880, 1000, 1150, 1350, 1600,
  2000, 3000,
];

/** COD searches that together hold the inorganic entries of interest, with the largest cell volume (Å³). */
const SEARCHES: [string, string, number][] = [
  ['s1', 'strictmin=1&strictmax=1', 3000],
  ['s2', 'strictmin=2&strictmax=2', 3000],
  ['s3', 'strictmin=3&strictmax=3&nel1=C', 3000],
  ['s3c', 'strictmin=3&strictmax=3&el1=C&nel1=H', 3000],
  ['s4', 'strictmin=4&strictmax=4&nel1=C', 3000],
  ['s4c', 'strictmin=4&strictmax=4&el1=C&el2=O&nel1=H&nel2=N', 3000],
  ['s5', 'strictmin=5&strictmax=5&nel1=C', 3000],
  ['s6', 'strictmin=6&strictmax=8&nel1=C', 3000],
  ['s5c', 'strictmin=4&strictmax=6&el1=C&el2=O&el3=H&nel1=N&nel2=P&nel3=S', 700],
  ['s9', 'strictmin=9&strictmax=14&nel1=C&nel2=N', 3000],
];

/** Downloads the search records (about 60 MB); a finished part is not downloaded again. */
export async function downloadRecords(): Promise<void> {
  mkdirSync(metaDir, { recursive: true });
  const pull = async (name: string, query: string, lo: number, hi: number): Promise<void> => {
    const file = new URL(`${name}_${lo}_${hi}.csv`, metaDir);
    if (existsSync(file)) return;
    const half = Math.round((lo + hi) / 2);
    try {
      const url = `${COD}/result?format=csv&${query}&vmin=${lo}&vmax=${hi}`;
      writeFileSync(file, await download(url, half > lo ? 3 : 14));
    } catch (error) {
      if (half === lo) throw error;
      await pull(name, query, lo, half);
      await pull(name, query, half, hi);
    }
    await sleep(500);
  };
  for (const [name, query, last] of SEARCHES)
    for (let k = 0; k + 1 < SLICES.length && (SLICES[k] as number) < last; k++)
      await pull(name, query, SLICES[k] as number, SLICES[k + 1] as number);
}

/** Rows of a quoted CSV text (quotes doubled inside a field), without comment lines. */
function parseCsv(text: string): Record<string, string>[] {
  const body = text.slice(text.search(/^file,/m));
  const end = body.indexOf('\n');
  const head = body.slice(0, end).trim().split(',');
  const rows: Record<string, string>[] = [];
  let row: string[] = [];
  const field = /"((?:[^"]|"")*)"(,|\r?\n|$)/gy;
  field.lastIndex = end + 1;
  for (let m = field.exec(body); m; m = field.exec(body)) {
    row.push((m[1] as string).replaceAll('""', '"'));
    if (m[2] !== ',') {
      if (row.length === head.length)
        rows.push(Object.fromEntries(head.map((h, i) => [h, row[i] as string])));
      row = [];
    }
  }
  return rows;
}

/** COD formula text such as "- O2 Ti -" as element counts, or null. */
export function codFormula(text: string): Record<string, number> | null {
  const counts: Record<string, number> = {};
  for (const token of text.split(/\s+/).filter((t) => t !== '' && t !== '-')) {
    const m = /^([A-Z][a-z]?)(\d*\.?\d*)$/.exec(token);
    if (!m) return null;
    const element = m[1] === 'D' ? 'H' : (m[1] as string);
    counts[element] = (counts[element] ?? 0) + (m[2] ? Number(m[2]) : 1);
  }
  return Object.keys(counts).length > 0 ? counts : null;
}

/** Atom fractions without hydrogen (often left out of a structure), as a comparable text. */
export function fractions(counts: Record<string, number>): string {
  const elements = Object.keys(counts).filter((e) => e !== 'H' || Object.keys(counts).length < 3);
  const total = elements.reduce((s, e) => s + (counts[e] as number), 0);
  return elements
    .sort()
    .map((e) => `${e}${((counts[e] as number) / total + 2e-4).toFixed(2)}`)
    .join(' ');
}

const UNSUITABLE =
  /pressure|compressi|kbar|\bGPa\b|\banvil|low[- ]temperature|high[- ]temperature|cryogenic|\b\d+ ?K\b|solid[- ]solution|dop(?:ed|ing)|substitut|metastable|shock|thermal expansion|mantle|irradiat|amorphous|incommensurate|modulated|theor|predict|ab initio|first[- ]principles/i;

const outside = (value: string, lo: number, hi: number) =>
  value !== '' && (Number(value) < lo || Number(value) > hi);

/** Room temperature and pressure, with coordinates, not withdrawn. */
function usable(r: CodRecord): boolean {
  return (
    r.flags.includes('has coordinates') &&
    r.onhold === '' &&
    r.status === '' &&
    r.method !== 'theoretical' &&
    Number(r.sgNumber) > 0 &&
    Number(r.vol) > 5 &&
    !outside(r.celltemp, 272, 305) &&
    !outside(r.diffrtemp, 272, 305) &&
    !outside(r.cellpressure, 0, 120) &&
    !outside(r.diffrpressure, 0, 120)
  );
}

const median = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[values.length >> 1] as number;
const paper = (r: CodRecord) => `${r.journal}|${r.year}|${r.firstpage}`;
const rFactor = (r: CodRecord) => {
  const values = [r.Rall, r.Robs, r.Rref].map(Number).filter((v) => v > 0);
  return values.length > 0 ? Math.min(...values) : 1;
};
/** Atoms per cell without hydrogen, from COD's cell formula. */
const atomsInCell = (r: CodRecord) =>
  Object.entries(codFormula(r.cellformula) ?? {})
    .filter(([element]) => element !== 'H')
    .reduce((s, [, n]) => s + n, 0);

/** Every record in the downloaded searches, once each. */
export function readRecords(): CodRecord[] {
  const byId = new Map<string, CodRecord>();
  for (const name of readdirSync(metaDir).filter((f) => f.endsWith('.csv')))
    for (const row of parseCsv(readFileSync(new URL(name, metaDir), 'utf8')))
      byId.set(row['file'] as string, row as unknown as CodRecord);
  const records = [...byId.values()];
  // Some records name the space group but not its number: take it from the others.
  const numbers = new Map(
    records.flatMap((r): [string, string][] =>
      Number(r.sgNumber) > 0 ? [[r.sg, r.sgNumber]] : [],
    ),
  );
  for (const r of records) if (!(Number(r.sgNumber) > 0)) r.sgNumber = numbers.get(r.sg) ?? '';
  return records;
}

/** Groups the records into phases and keeps the common ones: listed formulas, then the most published. */
export function selectGroups(records: readonly CodRecord[]): {
  groups: Group[];
  notFound: string[];
} {
  const wanted = new Map<string, { word: string; hydrogen: boolean }[]>();
  const unread: string[] = [];
  for (const word of Object.values(FORMULAS).join(' ').split(/\s+/).filter(Boolean)) {
    const counts = parseFormula(word);
    // The key leaves hydrogen out, so MnO2 and MnO2H share one: both are remembered.
    if (counts) {
      const key = fractions(counts);
      wanted.set(key, [...(wanted.get(key) ?? []), { word, hydrogen: 'H' in counts }]);
    } else unread.push(word);
  }

  interface Item {
    record: CodRecord;
    counts: Record<string, number>;
    key: string;
    volume: number;
  }
  const items: Item[] = [];
  for (const record of records) {
    if (!usable(record)) continue;
    const counts = codFormula(record.calcformula || record.formula);
    const atoms = atomsInCell(record);
    if (!counts || !(atoms > 0)) continue;
    items.push({ record, counts, key: fractions(counts), volume: Number(record.vol) / atoms });
  }
  // Minerals that are not listed as a formula are grouped by name: their compositions vary from sample to sample.
  const nameOf = (r: CodRecord) => {
    const name = r.mineral.replace(/\s*\(.*\)$/, '').trim();
    return /unnamed|synthetic|[ ~^]|\d/i.test(name)
      ? ''
      : name.charAt(0).toUpperCase() + name.slice(1);
  };
  const mineralOf = new Map<string, string>();
  const tally = new Map<string, Map<string, number>>();
  for (const { record, key } of items) {
    const name = nameOf(record);
    if (name === '') continue;
    const names = tally.get(`${key}|${record.sgNumber}`) ?? new Map<string, number>();
    names.set(name, (names.get(name) ?? 0) + 1);
    tally.set(`${key}|${record.sgNumber}`, names);
  }
  for (const [key, names] of tally)
    mineralOf.set(key, ([...names].sort((a, b) => b[1] - a[1])[0] as [string, number])[0]);

  const byPhase = new Map<string, Item[]>();
  for (const item of items) {
    const base = `${item.key}|${item.record.sgNumber}`;
    const name = nameOf(item.record) || (mineralOf.get(base) ?? '');
    const byName = name !== '' && !wanted.has(item.key);
    const key = byName ? `${name}|${item.record.sgNumber}` : base;
    const list = byPhase.get(key);
    if (list) list.push(item);
    else byPhase.set(key, [item]);
  }

  const groups: (Group & { wanted: string | null })[] = [];
  const found = new Set<string>();
  for (const list of byPhase.values()) {
    // Split where the volume per atom jumps by more than 3 %: another phase, or another state.
    list.sort((a, b) => a.volume - b.volume);
    const parts: Item[][] = [];
    for (const item of list) {
      const part = parts.at(-1);
      const before = part?.at(-1);
      if (part && before && item.volume / before.volume < 1.03) part.push(item);
      else parts.push([item]);
    }
    const largest = Math.max(...parts.map((p) => new Set(p.map((i) => paper(i.record))).size));
    for (const part of parts) {
      const publications = new Set(part.map((i) => paper(i.record))).size;
      const pin = part.find((i) => PINNED[i.record.file]);
      if (!pin && part.length < list.length && publications < Math.max(largest * 0.5, 1)) continue;
      const calm = part.filter((i) => !UNSUITABLE.test(i.record.title));
      const middle = median((calm.length > 0 ? calm : part).map((i) => i.volume));
      // The composition most samples have stands for the group.
      const keys = new Map<string, number>();
      for (const i of part) keys.set(i.key, (keys.get(i.key) ?? 0) + 1);
      const listed = [...keys.keys()].find((k) => wanted.has(k));
      const common = listed ?? ([...keys].sort((a, b) => b[1] - a[1])[0] as [string, number])[0];
      const cost = (i: Item) =>
        (UNSUITABLE.test(i.record.title + i.record.thermalhist + i.record.pressurehist) ? 3 : 0) +
        (i.key === common ? 0 : 2) +
        100 * Math.max(0, Math.abs(i.volume / middle - 1) - 0.002) +
        (/disorder/.test(i.record.flags) ? 1 : 0) +
        Math.min(rFactor(i.record), 0.2) * 5 +
        (Number(i.record.year) < 1950 ? 1 : 0);
      const ranked = [...part].sort(
        (a, b) => Number(b === pin) - Number(a === pin) || cost(a) - cost(b),
      );
      const first = ranked[0] as Item;
      const elements = Object.keys(first.counts);
      const mineral =
        nameOf(first.record) || (mineralOf.get(`${common}|${first.record.sgNumber}`) ?? '');
      // The listed formula with hydrogen when the entry has it, or when no other is listed.
      const words = listed ? (wanted.get(listed) ?? []) : [];
      const word =
        (words.find((w) => w.hydrogen === 'H' in first.counts) ?? words[0])?.word ?? null;
      const keep =
        listed !== undefined || (mineral !== '' && publications >= 2) || publications >= 3;
      // Molecular crystals are left out: there are far too many to choose from.
      const organic = (first.counts['C'] ?? 0) >= 2 && 'H' in first.counts && !listed;
      if (organic || !keep || Number(first.record.vol) > 12000 || elements.length > 9) continue;
      if (listed) found.add(listed);
      groups.push({
        name: PINNED[first.record.file] ?? NAMES[`${word}|${first.record.sgNumber}`] ?? mineral,
        counts: (word && parseFormula(word)) || first.counts,
        formula: word,
        pinned: pin !== undefined,
        spaceGroup: Number(first.record.sgNumber),
        publications,
        records: ranked.map((i) => i.record),
        wanted: listed ?? null,
      });
    }
  }
  // At most five forms of a listed formula, and only one of the less published ones.
  const forms = new Map<string, number>();
  const kept = groups
    .sort(
      (a, b) =>
        Number(b.wanted !== null) - Number(a.wanted !== null) || b.publications - a.publications,
    )
    .filter((g) => {
      if (!g.wanted || g.pinned) return true;
      const n = forms.get(g.wanted) ?? 0;
      forms.set(g.wanted, n + 1);
      return n === 0 || (n < 5 && (g.publications >= 2 || g.name !== ''));
    });
  return {
    groups: kept,
    notFound: [
      ...unread,
      ...[...wanted].filter(([k]) => !found.has(k)).map(([, w]) => w.map((x) => x.word).join('/')),
    ],
  };
}
