/*
 * What a table of numbers was measured with: a diffraction pattern, an infrared or UV-Vis
 * spectrum, or a TGA or DSC run.
 *
 * Evidence is used in this order:
 *  1. the heading of the columns ("2Theta", "Wavenumber (cm-1)", "Temp./°C;Mass/%"), when the
 *     numbers can be what the heading says;
 *  2. words in the lines above the table that name one technique only;
 *  3. the range, direction and step of the first column with the size of the values, when only one
 *     technique records data like that (the limits are in `CLEAR`).
 * Anything else is reported as unsure, with every technique the numbers allow, the likeliest first.
 * The limits are the ranges the instruments commonly cover (powder XRD up to 180° 2θ, UV-Vis-NIR
 * 190 to 3300 nm, mid-infrared 4000 to 400 cm⁻¹). They only order and word the suggestions, and
 * enter no result.
 */

import { HEAT_FLOW, MASS, TEMPERATURE } from '../thermal/import';
import type { ThermalTable } from '../thermal/types';
import { formatNumber } from '../xrd/parsers/numbers';

export type TableKind = 'xrd' | 'ftir' | 'uvvis' | 'tga' | 'dsc';

export interface TableGuess {
  kind: TableKind;
  /** One sentence saying why. */
  reason: string;
}

export interface TableVerdict {
  /** True when only one technique fits; `guesses` then holds that one. */
  sure: boolean;
  guesses: TableGuess[];
  /** What was found, for the user, when it is not sure. */
  note: string;
}

interface Column {
  first: number;
  last: number;
  min: number;
  max: number;
  /** 1 when every value is above the one before, -1 when below, else 0. */
  direction: 1 | -1 | 0;
  /** Median distance between neighbours. */
  step: number;
  /** True when every step is the median, give or take 5 % and rounding to two decimals. */
  even: boolean;
  count: number;
}

function describeColumn(values: ArrayLike<number>): Column {
  const count = values.length;
  let min = Infinity;
  let max = -Infinity;
  let up = 0;
  let down = 0;
  const steps: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = values[i] as number;
    min = Math.min(min, v);
    max = Math.max(max, v);
    if (i === 0) continue;
    const d = v - (values[i - 1] as number);
    if (d > 0) up++;
    if (d < 0) down++;
    steps.push(Math.abs(d));
  }
  const sorted = [...steps].sort((a, b) => a - b);
  const step = sorted[sorted.length >> 1] ?? 0;
  return {
    first: values[0] as number,
    last: values[count - 1] as number,
    min,
    max,
    direction: up === count - 1 ? 1 : down === count - 1 ? -1 : 0,
    step,
    even: step > 0 && steps.every((d) => Math.abs(d - step) <= 0.05 * step + 0.011),
    count,
  };
}

const HEADED: Record<'xrd' | 'ftir' | 'uvvis', RegExp> = {
  xrd: /2\s*[-*]?\s*(θ|theta\b|th\b)|two[\s-]*theta|°\s*2|^\s*(θ|theta|angle)\b/i,
  ftir: /wave\s*-?\s*numbers?|cm\s*\^?\s*[([]?\s*[-−–⁻]\s*[1¹]|1\s*\/\s*cm/i,
  uvvis: /wave\s*-?\s*length|\bnm\b/i,
};

/** Words in the lines above the table that name a technique. */
const NAMED: Record<TableKind, RegExp> = {
  xrd: /2\s*-?\s*(θ|theta\b)|two[\s-]?theta|k-?\s*alpha|diffract\w*|\bxrd\b|\banode\b/i,
  ftir: /infra-?red|\bft-?ir\b|\batr\b|wave\s*numbers?|cm\s*\^?\s*[-−–⁻]\s*[1¹]|1\/cm/i,
  uvvis: /\buv[\s\-/–]*vis\b|spectrophotomet\w*|wave\s*length\s*[([/,]?\s*nm\b/i,
  tga: /thermo-?\s*gravimet\w*|\bd?tga?\b|(weight|mass)\s*[([/]\s*(mg|%)/i,
  dsc: /\bdsc\b|heat\s*flow|calorimet\w*/i,
};
const RAMAN = /\braman\b/i;

const num = (v: number) => formatNumber(v, Math.abs(v) >= 100 ? 0 : 2);
const range = (c: Column) => `${num(c.first)} to ${num(c.last)}`;

/** The first column a furnace temperature could be in: a time column may stand before it. */
function temperatureColumn(columns: readonly Column[], names: readonly string[]): number {
  const headed = names.findIndex((n) => TEMPERATURE.test(n));
  if (headed !== -1) return headed;
  return columns
    .slice(0, 3)
    .findIndex((c) => c.max - c.min >= 50 && c.min >= -200 && c.max <= 2000 && c.count >= 10);
}

/** Whether the numbers can be what a technique records at all. */
function possible(kind: TableKind, x: Column, temperature: Column | undefined): boolean {
  switch (kind) {
    case 'xrd':
      return x.min >= -10 && x.max <= 180;
    case 'ftir':
      return x.min >= 5 && x.max >= 400 && x.max <= 16000;
    case 'uvvis':
      return x.min >= 100 && x.max >= 250 && x.max <= 3500;
    default:
      return temperature !== undefined && temperature.max - temperature.min >= 20;
  }
}

/** True when values stay near or below their start, as the mass of a heated sample does. */
const falls = (y: Column) =>
  y.min >= 0 && y.last < y.first && y.first >= y.min + 0.9 * (y.max - y.min);

/**
 * Numbers that only one technique records, without a heading to say so. Each limit keeps out the
 * other columns that share the range: time and point numbers (which start at 0), temperatures (which
 * start near room temperature, with a mass near 100 %), and Raman shifts (counts above 150).
 */
const CLEAR: Record<
  'xrd' | 'ftir' | 'uvvis',
  (x: Column, y: Column, extension: string) => boolean
> = {
  // Counts with peaks at even, fine steps.
  xrd: (x, y, extension) =>
    x.direction === 1 &&
    x.even &&
    x.min >= 1 &&
    x.max <= 170 &&
    x.max - x.min >= 10 &&
    x.step <= (/^xye?$/.test(extension) ? 0.1 : 0.05) &&
    x.count >= 200 &&
    y.min >= 0 &&
    y.max >= 50 &&
    y.min < 0.6 * y.max,
  // The usual mid-infrared scan, from high to low.
  ftir: (x, y) =>
    x.direction === -1 &&
    x.min >= 200 &&
    x.min <= 1800 &&
    x.max >= 3500 &&
    x.max <= 8000 &&
    y.max <= 150,
  // Even steps in nm over the ultraviolet edge and the visible.
  uvvis: (x, y) =>
    x.direction !== 0 &&
    x.even &&
    x.step >= 0.05 &&
    x.step <= 10 &&
    x.min >= 180 &&
    x.min <= 400 &&
    x.max >= 600 &&
    x.max <= 3300 &&
    y.min >= -0.5 &&
    y.max <= 150 &&
    !(x.direction === 1 && falls(y) && y.max > 8),
};

/** How well unlabelled numbers fit, only to put the likeliest first; 0 leaves a technique out. */
function likelihood(
  kind: TableKind,
  x: Column,
  temperature: Column | undefined,
  y: Column,
  extension: string,
): number {
  if (!possible(kind, x, temperature)) return 0;
  const add = (...points: [boolean, number][]) =>
    points.reduce((sum, [is, p]) => sum + (is ? p : 0), 1);
  switch (kind) {
    case 'xrd':
      return x.direction === 0
        ? 0
        : add(
            [x.step <= 0.1 && x.max - x.min >= 10, 3],
            [/^xye?$/.test(extension), 1],
            [x.min >= 1 && y.max >= 50, 1],
          );
    case 'ftir':
      return x.direction === 0 || x.max < 1000
        ? 0
        : add([x.max >= 3000, 2], [x.direction === -1, 1], [extension === 'dpt', 1]);
    case 'uvvis':
      return x.direction === 0
        ? 0
        : add([x.min >= 180 && x.min <= 450 && x.max >= 500, 2], [y.max <= 150, 0.5]);
    case 'tga': {
      const t = temperature as Column;
      if (t.max - t.min < 50) return 0;
      return falls(y) ? add([t.first >= 10 && t.first <= 60, 2], [y.first <= 110, 1]) : 0.5;
    }
    case 'dsc': {
      const t = temperature as Column;
      if (t.max - t.min < 50 || t.max > 1000 || falls(y)) return 0;
      return add([t.first >= -180 && t.first <= 60, 0.5], [y.min < 0, 1]);
    }
  }
}

function reasonFor(kind: TableKind, x: Column, temperature: Column | undefined, y: Column): string {
  const t = temperature ?? x;
  switch (kind) {
    case 'xrd':
      return `The x values run from ${range(x)} in steps of ${formatNumber(x.step, 3)}, as a diffraction angle (2θ) can.`;
    case 'ftir':
      return `The x values run from ${range(x)}, as an infrared spectrum in cm⁻¹ does.`;
    case 'uvvis':
      return `The x values run from ${range(x)}, as a wavelength in nm can.`;
    case 'tga':
      return falls(y)
        ? `A temperature from ${range(t)} °C with a mass that falls from ${range(y)} would fit.`
        : `A temperature from ${range(t)} °C with a mass beside it would fit.`;
    case 'dsc':
      return `A temperature from ${range(t)} °C with the heat flow beside it would fit.`;
  }
}

/** Decides what a table of numbers holds. `extension` is the file's, without the dot: only a hint. */
export function classifyTable(table: ThermalTable, extension = ''): TableVerdict {
  const columns = table.columns.map(describeColumn);
  const x = columns[0] as Column;
  const y = columns[1] ?? x;
  const names = table.names.map((n) => (/^Column \d+$/.test(n) ? '' : n));
  const head = `${table.headerText}\n${names.join('\n')}`;
  const at = temperatureColumn(columns, names);
  const temperature = columns[at];
  // Beside the temperature: the last column that is not the temperature itself.
  const besideT = columns[at === columns.length - 1 ? at - 1 : columns.length - 1] ?? y;
  const fits = (kind: TableKind) => possible(kind, x, temperature);
  const guess = (kind: TableKind, reason?: string): TableGuess => ({
    kind,
    reason:
      reason ?? reasonFor(kind, x, temperature, kind === 'tga' || kind === 'dsc' ? besideT : y),
  });
  const others = (without: readonly TableKind[]): TableGuess[] =>
    (['xrd', 'ftir', 'uvvis', 'tga', 'dsc'] as const)
      .map((kind) => ({
        kind,
        score: likelihood(
          kind,
          x,
          temperature,
          kind === 'tga' || kind === 'dsc' ? besideT : y,
          extension,
        ),
      }))
      .filter((s) => s.score > 0 && !without.includes(s.kind))
      .sort((a, b) => b.score - a.score)
      .map((s) => guess(s.kind));
  const sure = (kind: TableKind, reason: string): TableVerdict => ({
    sure: true,
    guesses: [guess(kind, reason)],
    note: '',
  });

  if (RAMAN.test(head))
    return {
      sure: false,
      guesses: [],
      note: 'The file says it is a Raman spectrum. No tool here analyses Raman spectra.',
    };

  // 1. The column headings.
  if (names.some((n) => TEMPERATURE.test(n))) {
    const heat = names.find((n) => HEAT_FLOW.test(n));
    const mass = names.find((n) => MASS.test(n) && !HEAT_FLOW.test(n));
    if (heat && mass)
      return {
        sure: false,
        guesses: [
          guess('tga', `Reads the mass column, headed "${mass}".`),
          guess('dsc', `Reads the heat flow column, headed "${heat}", and can show the mass too.`),
        ],
        note: 'This file holds both mass and heat flow against temperature.',
      };
    if (mass) return sure('tga', `The columns are headed temperature and "${mass}".`);
    if (heat) return sure('dsc', `The columns are headed temperature and "${heat}".`);
  }
  const heading = names[0] ?? '';
  const headed = TEMPERATURE.test(heading)
    ? []
    : (['xrd', 'ftir', 'uvvis'] as const).filter((kind) => HEADED[kind].test(heading));
  const [only] = headed;
  if (only && headed.length === 1) {
    if (fits(only)) return sure(only, `The first column is headed "${heading}".`);
    return {
      sure: false,
      guesses: others([only]),
      note: `The first column is headed "${heading}", but its values run from ${range(x)}, which ${
        only === 'xrd'
          ? 'cannot be 2θ in degrees'
          : only === 'ftir'
            ? 'is not a wavenumber in cm⁻¹ this site reads'
            : 'is not a wavelength in nm this site reads; convert it to nm (or, for an infrared spectrum, to cm⁻¹) first'
      }.`,
    };
  }

  // 2. A technique named above the table.
  const named = (['xrd', 'ftir', 'uvvis', 'tga', 'dsc'] as const).filter((k) =>
    NAMED[k].test(head),
  );
  const [one] = named;
  if (one && named.length === 1 && fits(one))
    return sure(one, `The lines above the numbers mention "${NAMED[one].exec(head)?.[0]}".`);

  // 3. The numbers themselves.
  const clear = (['xrd', 'ftir', 'uvvis'] as const).filter((k) => CLEAR[k](x, y, extension));
  const [clearly] = clear;
  if (clearly && clear.length === 1 && (named.length === 0 || named.includes(clearly)))
    return sure(clearly, reasonFor(clearly, x, temperature, y));

  const guesses = others([]);
  // Techniques named in the header come first.
  guesses.sort((a, b) => Number(named.includes(b.kind)) - Number(named.includes(a.kind)));
  return {
    sure: false,
    guesses,
    note:
      guesses.length === 0
        ? `The first column runs from ${range(x)}, which fits none of the tools.`
        : named.length > 1
          ? 'The lines above the numbers name more than one technique.'
          : 'The columns have no heading that says what they are.',
  };
}
