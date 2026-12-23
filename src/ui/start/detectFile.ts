import { classifyTable, type TableKind } from '../../core/fileKind/table';
import { importFtirFile } from '../../core/ftir/import';
import { jcampHeader, looksLikeJcamp, readJcamp, type JcampAxis } from '../../core/ftir/jcamp';
import { pixelNm, pixelPerNm } from '../../core/microscopy/pixelSize';
import { readInstrumentFile } from '../../core/spectrumFiles';
import { decodeText, hasNulBytes, isZip } from '../../core/text/bytes';
import { listZip } from '../../core/text/unzip';
import { LEGACY_XLS_ERROR, looksLikeXlsxEntries, xlsxToDelimitedText } from '../../core/text/xlsx';
import { importThermalText } from '../../core/thermal/import';
import { importFile, MAX_FILE_BYTES } from '../../core/xrd/import';
import { looksLikeBrml } from '../../core/xrd/parsers/brml';
import { looksLikeBrukerRaw } from '../../core/xrd/parsers/brukerRaw';
import { formatNumber } from '../../core/xrd/parsers/numbers';
import { looksLikePdCif } from '../../core/xrd/parsers/pdcif';
import { looksLikeRas } from '../../core/xrd/parsers/ras';
import { looksLikeRasx } from '../../core/xrd/parsers/rasx';
import { looksLikeXrdml } from '../../core/xrd/parsers/xrdml';
import { sniffFormat, storedPixelSize } from '../../modules/particles/decode';
import { SESSION_APP } from '../persist/sessionJson';
import type { Detected, Match } from './detected';

/*
 * Which tool a file belongs to, decided from what is in it. The extension is only a hint, where
 * the content allows more than one answer. This module holds every file reader, so it is loaded
 * when the first file is dropped.
 */

const TABLES: readonly TableKind[] = ['xrd', 'ftir', 'uvvis', 'tga', 'dsc'];

const extensionOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';

const sure = (to: Match['to'], reason: string): Detected => ({
  what: '',
  sure: true,
  matches: [{ to, reason }],
});

const refused = (problem: string): Detected => ({ what: problem, sure: false, matches: [] });

const GRAPH: Match[] = (['image-xrd', 'image-ftir', 'image-uvvis', 'image-thermal'] as const).map(
  (to) => ({
    to,
    reason: 'If it is a picture of a graph: the curve is traced and turned back into numbers.',
  }),
);
const MICROGRAPH: Match = {
  to: 'particles',
  reason: 'If it is an SEM or TEM image of particles: their sizes are measured.',
};
const RINGS: Match = {
  to: 'saed',
  reason: 'If it is an electron diffraction pattern with rings: they give d-spacings.',
};

async function detectImage(bytes: Uint8Array, format: string): Promise<Detected> {
  if (format === 'png' || format === 'jpeg')
    return {
      what: `A ${format.toUpperCase()} image does not say what it shows.`,
      sure: false,
      matches: [MICROGRAPH, RINGS, ...GRAPH],
    };
  const read = await storedPixelSize(bytes);
  if (!read.ok) return refused(read.error);
  const { pixelSize } = read;
  const size = pixelSize ? `${Number(pixelSize.x.toPrecision(4))} ${pixelSize.unit}` : '';
  if (pixelSize && pixelPerNm(pixelSize) !== null)
    return sure('saed', `The pixel size in the file is ${size}, so it is a diffraction pattern.`);
  if (pixelSize && pixelNm(pixelSize) !== null)
    return sure(
      'particles',
      `The pixel size in the file is ${size}, so it is an image of a sample.`,
    );
  return {
    what: pixelSize
      ? `The pixel size in the file is ${size}, which does not say whether this is an image of the sample or a diffraction pattern.`
      : 'The file gives no pixel size, so it does not say whether this is an image of the sample or a diffraction pattern.',
    sure: false,
    matches: [MICROGRAPH, RINGS],
  };
}

function detectJcamp(text: string): Detected {
  const { dataType, xUnit, xUnits } = jcampHeader(text);
  const type = dataType ? `"${dataType}"` : 'no data type';
  if (xUnit === null || /RAMAN|NMR|MASS|CHROMATO|DIFFRACT/.test(dataType))
    return refused(
      `A JCAMP-DX file with ${type}${xUnits ? ` and x in ${xUnits}` : ''}. No tool here reads that; infrared and UV-Vis spectra are read.`,
    );
  if (/UV|VISIBLE/.test(dataType)) return sure('uvvis', `The JCAMP-DX file states ${type}.`);
  if (/INFRA|\bF?T?IR\b/.test(dataType)) return sure('ftir', `The JCAMP-DX file states ${type}.`);

  // No type: the range decides, on the axis each tool uses.
  const span = (axis: JcampAxis) => {
    const read = readJcamp(text, axis);
    if (!read.ok) return null;
    const x = read.spectrum.x.filter(Number.isFinite);
    const ends = [x[0], x[x.length - 1]].filter((v) => v !== undefined);
    return ends.length > 0 ? { min: Math.min(...ends), max: Math.max(...ends) } : null;
  };
  const infrared: Match = { to: 'ftir', reason: '' };
  const uvvis: Match = { to: 'uvvis', reason: '' };
  const cm = xUnit === '' ? null : span('cm⁻¹');
  const nm = xUnit === '' ? null : span('nm');
  if (cm)
    infrared.reason = `Its x axis covers ${formatNumber(cm.min, 0)} to ${formatNumber(cm.max, 0)} cm⁻¹.`;
  if (nm)
    uvvis.reason = `Its x axis covers ${formatNumber(nm.min, 0)} to ${formatNumber(nm.max, 0)} nm.`;
  if (cm && cm.max <= 8000) return { what: '', sure: true, matches: [infrared] };
  if (nm && nm.max <= 1400) return { what: '', sure: true, matches: [uvvis] };
  return {
    what: `A JCAMP-DX file with ${type}${xUnit === '' ? ' and no x unit' : ''}.`,
    sure: false,
    matches: [
      { ...infrared, reason: infrared.reason || 'If it is an infrared spectrum against cm⁻¹.' },
      { ...uvvis, reason: uvvis.reason || 'If it is a UV-Vis spectrum against nm.' },
    ],
  };
}

function detectTable(text: string, extension: string): Detected {
  const read = importThermalText(text);
  if (!read.ok)
    return refused(
      'No table of numbers was found in this file, and it is not a format this site reads. The tools need columns of numbers, for example 2θ and intensity.',
    );
  const verdict = classifyTable(read.table, extension);
  return {
    what: verdict.note,
    sure: verdict.sure,
    matches: verdict.guesses.map((g) => ({ to: g.kind, reason: g.reason })),
    others: TABLES.filter((k) => !verdict.guesses.some((g) => g.kind === k)),
  };
}

function detectText(name: string, text: string): Detected {
  if (text.trim() === '') return refused('This file is empty.');
  const start = text.slice(0, 2000);
  if (/^\s*\{/.test(start)) {
    const app = /"app"\s*:\s*"([^"]*)"/.exec(start)?.[1];
    const session = /"kind"\s*:\s*"([^"]*)"/.exec(start)?.[1];
    return app === SESSION_APP && session
      ? { what: '', sure: true, matches: [], session }
      : refused('This JSON file is not a session saved by this site.');
  }
  if (looksLikeXrdml(text)) return sure('xrd', 'A PANalytical XRDML scan.');
  if (looksLikeRas(text)) return sure('xrd', 'A Rigaku RAS scan.');
  if (looksLikePdCif(text)) return sure('xrd', 'A powder CIF with a measured pattern.');
  if (/^\s*data_/im.test(text) && /_cell_length_a\b/i.test(text))
    return sure('cif', 'A crystal structure (CIF).');
  if (looksLikeJcamp(text)) return detectJcamp(text);
  if (/<svg[\s>]/i.test(start))
    return refused(
      'This is an SVG drawing. To trace a graph in it, save it as PNG and drop that file.',
    );
  return detectTable(text, extensionOf(name));
}

/** Text in UTF-8, or Latin-1 where the bytes are not UTF-8 (older instrument software). */
function textOf(bytes: Uint8Array): string {
  try {
    if (bytes[0] !== 0xff && bytes[0] !== 0xfe)
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8.
  }
  return decodeText(bytes, 'latin1');
}

const startsWith = (bytes: Uint8Array, text: string, at = 0) =>
  [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

async function detectZip(name: string, bytes: Uint8Array): Promise<Detected> {
  let names: string[];
  try {
    names = listZip(bytes).map((e) => e.name);
  } catch {
    return refused('This packed (ZIP) file is damaged and cannot be opened.');
  }
  if (looksLikeRasx(names)) return sure('xrd', 'A Rigaku RASX scan.');
  if (looksLikeBrml(names)) return sure('xrd', 'A Bruker BRML scan.');
  if (looksLikeXlsxEntries(names)) {
    const sheet = await xlsxToDelimitedText(bytes);
    return sheet.ok ? detectText(name, sheet.text) : refused(sheet.error);
  }
  return refused(
    'This is a packed (ZIP) file, but not a Bruker .brml, a Rigaku .rasx or an Excel .xlsx file. If it is an archive, unpack it and drop the files in it.',
  );
}

function detectBinary(name: string, bytes: Uint8Array, extension: string): Detected {
  if (startsWith(bytes, '\xd0\xcf\x11\xe0')) return refused(LEGACY_XLS_ERROR);
  // The readers know what the binary formats with these names are, and what to export instead.
  if (['raw', 'rd', 'sd'].includes(extension)) {
    const read = importFile(name, bytes);
    if (!read.ok) return refused(read.error);
  }
  if (['spa', 'spc', 'sp', '0'].includes(extension)) {
    const read = importFtirFile(name, bytes);
    if (!read.ok) return refused(read.error);
  }
  return refused(
    'This is a binary file that no tool here reads. In the instrument software, export the data as text or csv, then drop that file.',
  );
}

const TOO_BIG = 'This file is larger than 50 MB, far bigger than the data the tools read.';

/** Looks at one file's bytes and says which tool it is for. */
export async function detectBytes(name: string, bytes: Uint8Array): Promise<Detected> {
  if (bytes.length === 0) return refused('This file is empty.');
  const extension = extensionOf(name);

  const image = sniffFormat(bytes);
  if ('format' in image) return detectImage(bytes, image.format);
  if (startsWith(bytes, 'RIFF') && startsWith(bytes, 'WEBP', 8))
    return {
      what: 'A WebP image, which only the Plot Digitizer opens.',
      sure: false,
      matches: GRAPH,
    };
  if (startsWith(bytes, 'GIF8') || startsWith(bytes, 'BM'))
    if (hasNulBytes(bytes))
      return refused('This image format is not read here. Save it as PNG and drop that file.');
  if (startsWith(bytes, '%PDF'))
    return refused(
      'This is a PDF. To trace a graph in it, take a screenshot of the graph and drop that image.',
    );

  if (bytes.length > MAX_FILE_BYTES) return refused(TOO_BIG);
  if (isZip(bytes)) return detectZip(name, bytes);
  if (looksLikeBrukerRaw(bytes)) {
    // Older versions share the first letters; the reader knows which it can open.
    const read = importFile(name, bytes);
    return read.ok ? sure('xrd', 'A Bruker RAW scan (version 4).') : refused(read.error);
  }
  const spectrum = readInstrumentFile(bytes, extension);
  if (spectrum) {
    if (!spectrum.ok) return refused(spectrum.error);
    const { format, xUnit, xLabel } = spectrum.file;
    if (xUnit === 'wavenumber') return sure('ftir', `A ${format} file with x in cm⁻¹.`);
    if (xUnit === 'nm') return sure('uvvis', `A ${format} file with x in nm.`);
    return refused(
      xUnit === 'raman-shift'
        ? `This ${format} file holds a Raman spectrum. No tool here analyses Raman spectra.`
        : `The x axis of this ${format} file is ${xLabel}, not cm⁻¹ or nm, so no tool here can use it.`,
    );
  }
  const utf16 =
    (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  if (!utf16 && hasNulBytes(bytes)) return detectBinary(name, bytes, extension);
  return detectText(name, textOf(bytes));
}

export async function detectFile(file: File): Promise<Detected> {
  try {
    // Only images are read when they are this large: anything else is refused from its first bytes.
    if (file.size > MAX_FILE_BYTES) {
      const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
      if ('error' in sniffFormat(head)) return refused(TOO_BIG);
    }
    return await detectBytes(file.name, new Uint8Array(await file.arrayBuffer()));
  } catch {
    return refused('This file could not be read. It may be damaged, or still open elsewhere.');
  }
}
