/*
 * The size of a pixel as microscope software stores it: units, and the vendor tags of TIFF files.
 *
 * Where the size is in a TIFF (field numbers in decimal):
 *  - DigitalMicrograph export: 65003/65004 the unit, 65009/65010 the scale of x and y;
 *  - Thermo Fisher (FEI) SEM: 34682, a settings text with PixelWidth= and PixelHeight= in metres;
 *  - Zeiss SEM (SmartSEM): 34118, a settings text whose fourth line is the pixel size in metres on
 *    an image 1024 pixels wide, and usually "Image Pixel Size = 12.33 nm" for the stored image.
 *    The first has more digits, the second says what the image was; the first is used when the two
 *    agree;
 *  - ImageJ: 270, "unit=nm", with XResolution (282) in pixels per unit;
 *  - JEOL SightX: 270, an XML record with the magnification or camera length selected, and the
 *    detector's resolution in 282 and 296. Both are nominal values.
 * XResolution of any other file is a print resolution and says nothing about the sample.
 */

import { electronWavelength } from '../saed/wavelength.ts';
import type { PixelSize } from './dm.ts';

const NM_PER: Record<string, number> = {
  pm: 1e-3,
  å: 0.1,
  a: 0.1,
  angstrom: 0.1,
  nm: 1,
  nanometer: 1,
  nanometre: 1,
  µm: 1e3,
  um: 1e3,
  micron: 1e3,
  microns: 1e3,
  micrometer: 1e3,
  micrometre: 1e3,
  mm: 1e6,
  m: 1e9,
};

/** Unit names in one spelling: lower case, one kind of µ and Å, no spaces. */
const plain = (unit: string) =>
  unit
    .normalize('NFKC')
    .replaceAll('μ', 'µ')
    .replaceAll('\\u00B5', 'µ')
    .replace(/\s+/g, '')
    .toLowerCase();

/** Pixel width in nm, or null when the file's unit is not a length. */
export function pixelNm(size: PixelSize): number | null {
  const factor = NM_PER[plain(size.unit)];
  return factor === undefined ? null : size.x * factor;
}

/** Pixel width in 1/nm, or null when the file's unit is not a reciprocal length. */
export function pixelPerNm(size: PixelSize): number | null {
  const unit = plain(size.unit);
  const length = /^1\/(.+)$/.exec(unit)?.[1] ?? /^(.+?)\^?[-−]1$/.exec(unit)?.[1];
  const factor = length === undefined ? undefined : NM_PER[length];
  return factor === undefined ? null : size.x / factor;
}

/** Relative difference between the pixel's width and height, for a warning when it is not square. */
export function pixelAspect(size: PixelSize): number {
  return Math.abs(size.x - size.y) / size.x;
}

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

const textOf = (v: unknown): string =>
  typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v.join('\n') : '';

const metres = (x: number, y = x): PixelSize => ({ x: x * 1e9, y: y * 1e9, unit: 'nm' });

function feiSize(text: string): PixelSize | null {
  const x = Number(/^PixelWidth=(.+)$/m.exec(text)?.[1]);
  const y = Number(/^PixelHeight=(.+)$/m.exec(text)?.[1]);
  return positive(x) ? metres(x, positive(y) ? y : x) : null;
}

function zeissSize(text: string, width: number): PixelSize | null {
  const stored = Number(text.split(/\r?\n/)[3]);
  const exact = positive(stored) ? (stored * 1024) / width : null;
  const label = /^Image Pixel Size\s*=\s*([\d.eE+-]+)\s*(\S+)/m.exec(text);
  const factor = label ? NM_PER[plain(label[2] as string)] : undefined;
  const stated = label && factor !== undefined ? Number(label[1]) * factor * 1e-9 : null;
  if (positive(stated) && (exact === null || Math.abs(exact - stated) > 2e-3 * stated))
    return metres(stated);
  return exact === null ? null : metres(exact);
}

function imageJSize(text: string, xRes: unknown, yRes: unknown): PixelSize | null {
  const unit = /^unit=(.+)$/m.exec(text)?.[1]?.trim();
  if (!text.startsWith('ImageJ=') || !unit || !positive(xRes)) return null;
  const decoded = plain(unit) === 'pixel' || plain(unit) === 'inch' ? null : unit;
  return decoded === null
    ? null
    : { x: 1 / xRes, y: positive(yRes) ? 1 / yRes : 1 / xRes, unit: decoded };
}

function jeolSize(text: string, xRes: unknown, resolutionUnit: unknown): TiffSettings | null {
  const tag = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(text)?.[1] ?? '';
  // The first <SelectorValue> and <ModeString> belong to the image-forming system.
  const value = Number(tag('SelectorValue'));
  const volts = Number(tag('AccelerationVoltage'));
  if (!text.includes('<TemReporter') || !positive(value) || !positive(xRes)) return null;
  const pixelMetres = (resolutionUnit === 3 ? 0.01 : 0.0254) / xRes;
  const kV = positive(volts) ? volts / 1000 : null;
  const nominal =
    'The pixel size comes from the nominal value the microscope stored, which can be a few percent off.';
  if (tag('ModeString') === 'MAG')
    return { pixelSize: metres(pixelMetres / value), kV, notes: [nominal] };
  const toMetres = { mm: 1e-3, cm: 1e-2, m: 1 }[tag('SelectorUnitString')];
  if (tag('ModeString') !== 'DIFF' || kV === null || toMetres === undefined) return null;
  const perPixel = pixelMetres / (value * toMetres * electronWavelength(kV) * 0.1);
  return { pixelSize: { x: perPixel, y: perPixel, unit: '1/nm' }, kV, notes: [nominal] };
}

export interface TiffSettings {
  pixelSize: PixelSize | null;
  kV: number | null;
  notes: string[];
}

/** The pixel size (and voltage) stored in a TIFF's fields by the microscope software. */
export function tiffSettings(fields: ReadonlyMap<number, unknown>, width: number): TiffSettings {
  const none: TiffSettings = { pixelSize: null, kV: null, notes: [] };
  const dmUnit = textOf(fields.get(65003)).replaceAll('\0', '').trim();
  const dmX = fields.get(65009);
  const dmY = fields.get(65010);
  if (dmUnit && positive(dmX))
    return { ...none, pixelSize: { x: dmX, y: positive(dmY) ? dmY : dmX, unit: dmUnit } };
  const fei = feiSize(textOf(fields.get(34682)));
  if (fei) return { ...none, pixelSize: fei };
  const zeiss = zeissSize(textOf(fields.get(34118)), width);
  if (zeiss) return { ...none, pixelSize: zeiss };
  const description = textOf(fields.get(270));
  const imageJ = imageJSize(description, fields.get(282), fields.get(283));
  if (imageJ) return { ...none, pixelSize: imageJ };
  return jeolSize(description, fields.get(282), fields.get(296)) ?? none;
}
