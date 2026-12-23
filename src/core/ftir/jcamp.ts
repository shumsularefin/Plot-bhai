import { parseNumber } from '../xrd/parsers/numbers';
import type { DataMessage } from '../xrd/types';

/** The axis a spectrum is wanted on: wavenumber (FTIR) or wavelength (UV-Vis). */
export type JcampAxis = 'cm⁻¹' | 'nm';

/** What a JCAMP-DX file gave us, before validation, in file order. */
export interface JcampSpectrum {
  title: string;
  /** Wavenumber in cm⁻¹. */
  wavenumber: number[];
  values: number[];
  /** Y unit as written, upper case, for example "ABSORBANCE" or "TRANSMITTANCE". */
  yUnits: string;
  notes: DataMessage[];
}

export type JcampResult = { ok: true; spectrum: JcampSpectrum } | { ok: false; error: string };

/** The same on either axis: x is wavenumber in cm⁻¹ or wavelength in nm, as asked for. */
export type JcampOnAxis =
  | { ok: true; spectrum: Omit<JcampSpectrum, 'wavenumber'> & { x: number[] } }
  | { ok: false; error: string };

export const looksLikeJcamp = (text: string): boolean => /^\s*##\s*TITLE\s*=/im.test(text);

/** Label normalised as the JCAMP-DX standard asks: upper case, no spaces, dashes or slashes. */
const normaliseLabel = (label: string) => label.replace(/[\s\-_/]/g, '').toUpperCase();

/** Labelled data records (##LABEL=value) in order; text after "$$" is a comment. */
function records(text: string): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/\$\$.*$/, '');
    const start = /^\s*##([^=]*)=(.*)$/.exec(line);
    if (start) out.push({ label: normaliseLabel(start[1] ?? ''), value: (start[2] ?? '').trim() });
    else if (out.length > 0 && line.trim() !== '') {
      const last = out[out.length - 1] as { label: string; value: string };
      last.value += `\n${line.trim()}`;
    }
  }
  return out;
}

/** The x unit a file states: a unit this site converts, '' when none is stated, or null for any other. */
export type JcampXUnit = 'cm⁻¹' | 'µm' | 'nm' | '' | null;

function xUnitOf(text: string): JcampXUnit {
  const unit = text.toUpperCase().replace(/\s/g, '');
  if (unit === '') return '';
  if (/^(1\/CM|CM-1|CM\^-1|WAVENUMBERS?\(CM-1\))$/.test(unit)) return 'cm⁻¹';
  if (/^(MICROMETERS|MICRONS|WAVELENGTH\((UM|MICROMETERS|MICRONS)\))$/.test(unit)) return 'µm';
  if (/^(NANOMETERS|NM|WAVELENGTH\((NM|NANOMETERS)\))$/.test(unit)) return 'nm';
  return null;
}

/** What a JCAMP-DX file says it holds, without reading the numbers. */
export interface JcampHeader {
  /** ##DATA TYPE as written, upper case, for example "INFRARED SPECTRUM". */
  dataType: string;
  xUnit: JcampXUnit;
  /** ##XUNITS as written. */
  xUnits: string;
}

export function jcampHeader(text: string): JcampHeader {
  const value = (label: string) =>
    (records(text).find((r) => r.label === label)?.value ?? '').split('\n')[0]?.trim() ?? '';
  const xUnits = value('XUNITS');
  return { dataType: value('DATATYPE').toUpperCase(), xUnit: xUnitOf(xUnits), xUnits };
}

/** Values of one unit in the other: 10⁴ µm = 10⁷ nm = 1 cm. */
function converter(
  from: 'cm⁻¹' | 'µm' | 'nm',
  to: JcampAxis,
): { convert: (x: number) => number; how: string } {
  const inverse = (k: number) => (x: number) => (x > 0 ? k / x : Number.NaN);
  if (from === to) return { convert: (x) => x, how: '' };
  if (to === 'cm⁻¹')
    return from === 'µm'
      ? {
          convert: inverse(1e4),
          how: 'The X axis was in micrometres and was converted to cm⁻¹ (10⁴ / µm).',
        }
      : {
          convert: inverse(1e7),
          how: 'The X axis was in nanometres and was converted to cm⁻¹ (10⁷ / nm).',
        };
  return from === 'µm'
    ? {
        convert: (x) => x * 1000,
        how: 'The X axis was in micrometres and was converted to nm (1000 × µm).',
      }
    : {
        convert: inverse(1e7),
        how: 'The X axis was in cm⁻¹ and was converted to nm (10⁷ / cm⁻¹).',
      };
}

const COMPRESSED =
  'This JCAMP-DX file stores its numbers in a compressed form (letters in the data), which this site cannot read. Export the spectrum as plain JCAMP-DX or as .csv from the instrument software.';

/**
 * Reads the first spectrum of a JCAMP-DX file. Written from the format as I know it and tested
 * on generated files only; not checked against the standard's text or an instrument file. Supported: ##XYDATA=(X++(Y..Y)) with
 * plain decimal numbers, and ##XYPOINTS=(XY..XY). X is scaled by ##XFACTOR and Y by ##YFACTOR.
 * With ##FIRSTX, ##LASTX and ##NPOINTS the spacing of the points on a line is exact; without
 * them it comes from the next line's X value. X units: 1/CM, MICROMETERS or NANOMETERS, turned
 * into the axis asked for (cm⁻¹ = 10⁴ / µm = 10⁷ / nm). The compressed forms (SQZ, DIF, DUP) and
 * files with several spectra beyond the first are not supported; a note says so.
 */
export function readJcamp(text: string, axis: JcampAxis): JcampOnAxis {
  const recs = records(text);
  const get = (label: string) => recs.find((r) => r.label === label)?.value;
  const notes: DataMessage[] = [];

  const dataIndex = recs.findIndex((r) => r.label === 'XYDATA' || r.label === 'XYPOINTS');
  if (dataIndex < 0) {
    return {
      ok: false,
      error:
        'This JCAMP-DX file has no XYDATA or XYPOINTS table of numbers (it may be a peak table or a different data type).',
    };
  }
  const data = recs[dataIndex] as { label: string; value: string };
  const further = recs
    .slice(dataIndex + 1)
    .filter((r) => r.label === 'XYDATA' || r.label === 'XYPOINTS').length;
  if (further > 0) {
    notes.push({
      level: 'warning',
      text: 'This file holds more than one spectrum. Only the first was read.',
    });
  }

  const xFactor = parseNumber(get('XFACTOR') ?? '1') || 1;
  const yFactor = parseNumber(get('YFACTOR') ?? '1') || 1;
  const yUnits = (get('YUNITS') ?? '').toUpperCase().trim();

  const unit = xUnitOf(get('XUNITS') ?? '');
  if (unit === null) {
    return {
      ok: false,
      error: `The X units of this file are "${get('XUNITS')}", which this site does not read. It needs 1/CM (wavenumber), micrometres or nanometres.`,
    };
  }
  if (unit === '') {
    notes.push({
      level: 'warning',
      text: `The file does not state its X units; ${axis} was assumed.`,
    });
  }
  const { convert, how } = converter(unit === '' ? axis : unit, axis);
  if (how) notes.push({ level: 'info', text: how });

  const body = data.value.split('\n').slice(1);
  const xs: number[] = [];
  const ys: number[] = [];

  if (data.label === 'XYPOINTS' || /XY\s*\.\./i.test(data.value.split('\n')[0] ?? '')) {
    for (const line of body) {
      const tokens = line
        .replace(/;/g, ' ')
        .trim()
        .split(/[\s,]+/)
        .filter((t) => t !== '');
      for (let i = 0; i + 1 < tokens.length; i += 2) {
        const x = parseNumber(tokens[i] as string);
        const y = parseNumber(tokens[i + 1] as string);
        if (Number.isNaN(x) || Number.isNaN(y)) return { ok: false, error: COMPRESSED };
        xs.push(x * xFactor);
        ys.push(y * yFactor);
      }
    }
  } else {
    const lines: { x: number; y: number[] }[] = [];
    for (const line of body) {
      const tokens = line
        .trim()
        .split(/[\s,]+/)
        .filter((t) => t !== '');
      if (tokens.length < 2) continue;
      const numbers = tokens.map(parseNumber);
      if (numbers.some(Number.isNaN)) return { ok: false, error: COMPRESSED };
      lines.push({
        x: (numbers[0] as number) * xFactor,
        y: numbers.slice(1).map((v) => v * yFactor),
      });
    }
    const first = parseNumber(get('FIRSTX') ?? '');
    const last = parseNumber(get('LASTX') ?? '');
    const count = parseNumber(get('NPOINTS') ?? '');
    let delta: number | null =
      Number.isFinite(first) && Number.isFinite(last) && count > 1
        ? (last - first) / (count - 1)
        : null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] as { x: number; y: number[] };
      const next = lines[i + 1];
      const step = delta ?? (next ? (next.x - line.x) / line.y.length : i > 0 ? Number.NaN : 0);
      if (delta === null && Number.isFinite(step)) delta = step;
      line.y.forEach((y, k) => {
        xs.push(line.x + k * (delta ?? step));
        ys.push(y);
      });
    }
  }
  if (xs.length === 0)
    return { ok: false, error: 'No numbers were found in the data table of this JCAMP-DX file.' };

  const count = parseNumber(get('NPOINTS') ?? '');
  if (Number.isFinite(count) && count !== xs.length) {
    notes.push({
      level: 'warning',
      text: `The file says it has ${count} points but ${xs.length} were read.`,
    });
  }
  return {
    ok: true,
    spectrum: {
      title: (get('TITLE') ?? '').split('\n')[0] ?? '',
      x: xs.map(convert),
      values: ys,
      yUnits,
      notes,
    },
  };
}

/** Reads the first spectrum of a JCAMP-DX file against wavenumber; see `readJcamp`. */
export function parseJcamp(text: string): JcampResult {
  const read = readJcamp(text, 'cm⁻¹');
  if (!read.ok) return read;
  const { x, ...rest } = read.spectrum;
  return { ok: true, spectrum: { ...rest, wavenumber: x } };
}
